import assert from "node:assert/strict";
import test from "node:test";
import { drawingSchema, type Drawing, type FlowNode, type WorkNode } from "../shared/flow";
import { alignLegacyPortRows } from "../shared/flow-layout";
import { arrowAtMidpoint, contains, duplicateNodes, fitCamera, linkSelectionAt, links, movePositions, nodeHeight, nodesInBox, nodeWidth, place, portAt, removeNode, reverseLinkAt, route, routedLinks, routeSignature, setLink, toScreen, toWorld, zoomAt } from "./flow-geometry";
import { rebaseRunDraft, runGraphChanges } from "./flow-run-draft";
import { placeArrows, routeHops, routeJunctions, tracedLinks, type Route, type RoutePoint } from "./flow-route";

const actor=(id:string,x=0,y=0):WorkNode=>({id,x,y,name:id,kind:"agent",workspaceId:"ws",provider:"codex",skill:"",prompt:"",next:[],join:"any"});
const gate:FlowNode={id:"gate",x:-450,y:100,name:"Gate",kind:"human",yes:null,no:null};
const graph:Drawing={id:"g",project:"p",revision:3,name:"G",entry:"a",nodes:[actor("a"),gate]};
// Two collinear segments that share more than a pixel would draw as one line.
function overlap(a:readonly RoutePoint[],b:readonly RoutePoint[]){
  for(let i=1;i<a.length;i++) for(let j=1;j<b.length;j++){
    const [p,q,r,s]=[a[i-1],a[i],b[j-1],b[j]];
    if(p.y===q.y&&r.y===s.y&&p.y===r.y&&Math.min(Math.max(p.x,q.x),Math.max(r.x,s.x))-Math.max(Math.min(p.x,q.x),Math.min(r.x,s.x))>1) return true;
    if(p.x===q.x&&r.x===s.x&&p.x===r.x&&Math.min(Math.max(p.y,q.y),Math.max(r.y,s.y))-Math.max(Math.min(p.y,q.y),Math.min(r.y,s.y))>1) return true;
  }
  return false;
}
// Whether any segment passes through the inside of the node box.
function crosses(points:readonly RoutePoint[],node:FlowNode){
  const x0=node.x,x1=node.x+nodeWidth,y0=node.y,y1=node.y+nodeHeight(node);
  return points.slice(1).some((q,i)=>{
    const p=points[i];
    if(p.y===q.y) return p.y>y0&&p.y<y1&&Math.max(p.x,q.x)>x0&&Math.min(p.x,q.x)<x1;
    return p.x>x0&&p.x<x1&&Math.max(p.y,q.y)>y0&&Math.min(p.y,q.y)<y1;
  });
}
test("框选后整组移动保持间距，复制只重接组内连线和 PR 来源",()=>{
  const task:WorkNode={...actor("task",0,0),next:["hook","outside"],worktree:{base:"refs/heads/main",branchName:"fix/source",branchMode:"exact"},
    deliverables:[{id:"pr",name:"PR",des:"",check:{type:"github-pr"}}]};
  const hook:FlowNode={id:"hook",name:"PR",kind:"webhook",event:"either",x:300,y:60,yes:"outside",no:"task",
    pullRequest:{autoMerge:false,node:"task",item:"pr"}};
  const nodes=[task,hook,actor("outside",750,0)];
  assert.deepEqual(nodesInBox(nodes,{x:360,y:100},{x:-10,y:-10}),["task","hook"]);
  assert.deepEqual([...movePositions([task,hook],{x:1_000_000,y:-30}).values()],[
    {x:999700,y:-30},{x:1000000,y:30},
  ]);
  let i=0;
  const copy=duplicateNodes([task,hook],{x:200,y:220},nodes,()=>"copy"+ ++i);
  assert.deepEqual(links(copy),[{source:"copy1",port:"next",target:"copy2"},{source:"copy2",port:"no",target:"copy1"}]);
  assert.equal(copy[1].x-copy[0].x,300);
  assert.equal(copy[1].y-copy[0].y,60);
  assert.deepEqual(copy[0].kind==="agent"&&copy[0].worktree?.base,"refs/heads/main");
  assert.equal(copy[0].kind==="agent"&&copy[0].worktree?.branchName,undefined);
  const fixed={...task,workspaceId:"",worktree:{base:"dev/0.4.12",baseMode:"remote" as const,projectId:"p",branchName:"feat/ui"}};
  const next=duplicateNodes([fixed],{x:0,y:0},nodes,()=>"fixed-copy")[0] as WorkNode;
  assert.equal(next.worktree?.base,"dev/0.4.12");
  assert.equal(next.worktree?.baseMode,"remote");
  assert.equal(next.worktree?.projectId,"p");
  assert.equal(next.worktree?.branchName,undefined);
  assert.deepEqual(copy[1].kind==="webhook"&&copy[1].pullRequest,{autoMerge:false,node:"copy1",item:"pr"});
  assert.deepEqual(task.next,["hook","outside"]);
  assert.deepEqual(links(duplicateNodes([task],{x:0,y:0},nodes,()=>"single")),[]);
  // A relay follows its source into the copy; a source left behind leaves relay on with no node chosen.
  const relay:WorkNode={...actor("relay",0,200),relay:"task"};
  let j=0;
  const relays=duplicateNodes([task,relay],{x:0,y:0},nodes,()=>"r"+ ++j);
  assert.equal(relays[1].kind==="agent"&&relays[1].relay,"r1");
  const alone=duplicateNodes([relay],{x:0,y:0},nodes,()=>"alone")[0];
  assert.equal(alone.kind==="agent"&&alone.relay,"");
});
test("画布从判断的同一出口可反复接线，删除单条连线或节点保留其余分支",()=>{
  const existing=setLink(graph,{source:"gate",port:"yes",target:"a"});
  const staged={...existing,nodes:[...existing.nodes,actor("b"),actor("c")]};
  const b={source:"gate",port:"yes",target:"b"} as const;
  const c={...b,target:"c"} as const;
  const no={...b,port:"no"} as const;
  const otherNo={...no,target:"c"};
  const branches=[b,c,no,otherNo].reduce((draft,edge)=>setLink(draft,edge),staged);
  assert.deepEqual(links(drawingSchema.parse(branches).nodes).map(e=>[e.port,e.target]),
    [["yes","a"],["yes","b"],["yes","c"],["no","b"],["no","c"]]);
  assert.equal(setLink(branches,b),branches);
  assert.equal(routedLinks(branches.nodes).length,5);
  assert.deepEqual(links(setLink(branches,b,true).nodes).map(e=>e.target),["a","c","b","c"]);
  assert.deepEqual(links(removeNode(branches,"b").nodes).map(e=>e.target),["a","c","c"]);
  assert.deepEqual(links(removeNode(branches,"a").nodes).map(e=>e.target),["b","c","b","c"]);
  assert.deepEqual(links(existing.nodes).map(e=>e.target),["a"]);
});
test("反拖到来源出口只断开指定的节点和分支",()=>{
  const yes={source:"gate",port:"yes",target:"a"} as const;
  const no={...yes,port:"no"} as const;
  const sibling={...yes,target:"b"};
  const incoming={source:"b",port:"next",target:"a"} as const;
  const staged={...graph,nodes:[...graph.nodes,actor("b",420,100),actor("unrelated",-440,100)]};
  const drawing=[yes,no,sibling,incoming].reduce((draft,edge)=>setLink(draft,edge),staged);
  const edges=links(drawing.nodes);
  const hit=(target:string,p:ReturnType<typeof portAt>,eligible=edges,radius=10)=>
    reverseLinkAt(eligible,drawing.nodes,target,p,radius);
  const yesPort=portAt(gate,"yes");
  const edge=hit("a",yesPort);
  assert.deepEqual(edge,yes);
  assert.deepEqual(links(setLink(drawing,edge!,true).nodes),[sibling,no,incoming]);
  assert.deepEqual(hit("a",portAt(gate,"no")),no);
  assert.deepEqual(hit("a",portAt(drawing.nodes[2],"next")),incoming);
  assert.equal(hit("b",portAt(gate,"no")),undefined);
  assert.equal(hit("a",yesPort,edges.filter(edge=>edge!==edges[0])),undefined);
  assert.equal(hit("a",portAt(drawing.nodes[3],"next"),edges,20),undefined);
  assert.equal(hit("a",gate),undefined);
});
test("新根、汇合和旧节点坐标计入运行增量，独立节点定义不携带出边",()=>{
  const original=setLink(graph,{source:"a",port:"next",target:"gate"});
  const moved={...original,nodes:[{...original.nodes[0],x:12,y:36},original.nodes[1],actor("root"),{...actor("join"),join:"all" as const}]};
  const first={source:"root",port:"next",target:"join"} as const;
  const second={source:"a",port:"next",target:"join"} as const;
  const draft=setLink(setLink(moved,first),second);
  const changes=runGraphChanges(original,draft);
  assert.deepEqual(changes.nodes,[actor("root"),{...actor("join"),join:"all"}]);
  assert.deepEqual(changes.links,[second,first]);
  assert.deepEqual(changes.moves,[{node:"a",fromX:0,fromY:0,x:12,y:36}]);
  assert.deepEqual(runGraphChanges(original,original),{nodes:[],links:[],moves:[]});
  // A fresh host poll can add another branch and move an existing node while this draft is open.
  const latest=setLink({...original,nodes:[{...original.nodes[0],x:40,y:0},original.nodes[1],actor("other")]},
    {source:"gate",port:"yes",target:"other"});
  const merged=rebaseRunDraft(latest,changes);
  assert.deepEqual(merged.nodes.map(n=>n.id),["a","gate","other","root","join"]);
  assert.deepEqual(links(merged.nodes).map(e=>[e.source,e.target]),[["a","gate"],["a","join"],["gate","other"],["root","join"]]);
  assert.equal(merged.nodes[0].x,40);
  assert.deepEqual(runGraphChanges(latest,merged),{...changes,moves:[]});
  assert.deepEqual(rebaseRunDraft(original,changes),draft);
  const collision={...original,nodes:[...original.nodes,actor("root")]};
  assert.throws(()=>rebaseRunDraft(collision,changes),/同一 ID/);
  const priorConfigEdits={...original,entry:null,nodes:[{...graph.nodes[0],name:"旧点的新名字"}]};
  const renamed=runGraphChanges(original,priorConfigEdits);
  assert.equal(renamed.updates?.[0].after.name,"旧点的新名字");
  const space=original.nodes.map(n=>({...n,name:n.name+" "}));
  assert.equal(runGraphChanges(original,{...original,nodes:space}).updates?.[0].after.name,"a ");
  const withRename=rebaseRunDraft(latest,renamed);
  assert.equal(withRename.nodes[0].x,40);
  assert.equal(withRename.nodes[0].name,"旧点的新名字");
  assert.deepEqual(links(withRename.nodes),links(latest.nodes));
  const concurrent={...latest,nodes:latest.nodes.map(n=>({...n,name:"另一位用户已改名"}))};
  assert.deepEqual(rebaseRunDraft(concurrent,renamed),concurrent);
});
test("运行中改通用设置计入运行增量，空目标等于未填写，合并时别处的修改优先",()=>{
  const original={...graph,goal:"旧目标"};
  const draft={...original,goal:"新目标",suggestedSubagents:[{profileId:"reader",purpose:""}]};
  const changes=runGraphChanges(original,draft);
  assert.deepEqual(changes.overview,{before:{goal:"旧目标"},after:{goal:"新目标",suggestedSubagents:[{profileId:"reader"}]}});
  assert.equal(runGraphChanges({...graph,goal:""},{...graph,goal:"  ",suggestedSubagents:[]}).overview,undefined);
  // A node moved elsewhere keeps its new place, and the draft's goal lands on it.
  const latest={...original,nodes:[{...original.nodes[0],x:40},...original.nodes.slice(1)]};
  const merged=rebaseRunDraft(latest,changes);
  assert.equal(merged.goal,"新目标");
  assert.deepEqual(merged.suggestedSubagents,[{profileId:"reader"}]);
  assert.equal(merged.nodes[0].x,40);
  // The goal changed elsewhere in the meantime: the latest stays, and nothing is left to apply.
  const elsewhere={...latest,goal:"别处的目标"};
  assert.equal(rebaseRunDraft(elsewhere,changes).goal,"别处的目标");
  assert.equal(runGraphChanges(elsewhere,rebaseRunDraft(elsewhere,changes)).overview,undefined);
  // Clearing the goal drops it from the graph.
  const clearing=runGraphChanges(original,{...original,goal:undefined});
  assert.deepEqual(clearing.overview,{before:{goal:"旧目标"},after:{}});
  assert.equal("goal" in rebaseRunDraft(original,clearing),false);
});
test("连线箭头按全长居中，回线朝左，中点在折角时沿下一段",()=>{
  assert.deepEqual(arrowAtMidpoint([{x:0,y:10},{x:130,y:10}]),{x:65,y:10,dx:1,dy:0});
  assert.deepEqual(arrowAtMidpoint([{x:120,y:10},{x:120,y:30},{x:10,y:30},{x:10,y:70}]),{x:55,y:30,dx:-1,dy:0});
  assert.deepEqual(arrowAtMidpoint([{x:0,y:16},{x:12,y:16},{x:12,y:16},{x:12,y:4}]),{x:12,y:16,dx:0,dy:-1});
  assert.equal(arrowAtMidpoint([{x:4,y:4},{x:4,y:4}]),null);
});
test("旧图兼容，节点可保存在原点四周，网格吸附按世界坐标计算",()=>{
  assert.deepEqual(drawingSchema.parse({...graph,systemId:"old-link"}),graph);
  assert.deepEqual(place({x:-124.4,y:127.8},true),{x:-120,y:132});
  assert.deepEqual(place({x:-124.4,y:127.8},false),{x:-124,y:128});
});
test("四种节点按侧端口中心吸附，已有自由摆放的节点也可作为对齐参照",()=>{
  for (const kind of ["agent","human","webhook"] as const) {
    const half=nodeHeight({kind})/2;
    for (const center of [-242,-1,0,59,242]) {
      const point=place({x:111,y:center-half},true,kind);
      const agent=place({x:0,y:center-34},true,"agent");
      assert.equal(point.y+half,agent.y+34);
      assert.equal(point.x,108);
    }
    const peer=actor("free",0,11);
    assert.equal(place({x:111,y:47-half},true,kind,[peer]).y+half,45);
    assert.equal(place({x:111,y:47-half},false,kind,[peer]).y+half,47);
    assert.equal(place({x:111,y:47-half},true,kind,[peer],"free").y+half,46);
  }
});
test("旧图中矩形和菱形的侧线拉直，已水平的后继随行，回路和独立行保留",()=>{
  const input=[
    {...actor("a",0,-276),next:["gate"]},
    {...gate,x:444,y:-288,yes:"b",no:"a"},
    actor("b",720,-272), // Already level with the old diamond.
    actor("other",960,-272),
  ];
  const nodes=alignLegacyPortRows(input);
  assert.deepEqual(nodes.map(n=>n.y),[-276,-292,-276,-272]);
  assert.deepEqual(input.map(n=>n.y),[-276,-288,-272,-272]);
  assert.strictEqual(alignLegacyPortRows(nodes),nodes);
  for(const edge of routedLinks(nodes)) {
    if(edge.port==="no") {
      assert.deepEqual(edge.points[0],portAt(nodes[1],"no"));
      assert.deepEqual(edge.points.at(-1),portAt(nodes[0],"in"));
      continue;
    }
    assert.equal(edge.points.length,2);
    assert(edge.points.every(p=>p.y===-242));
    assert.equal(arrowAtMidpoint(edge.points)?.dx,1);
  }
  const otherRow=[{...input[0],y:-264},...input.slice(1)];
  assert.strictEqual(alignLegacyPortRows(otherRow),otherRow);
  const noOnly=[actor("a",0,-276),{...gate,x:444,y:-288,no:"a",yes:null}];
  assert.strictEqual(alignLegacyPortRows(noOnly),noOnly);
  const closeGate={...nodes[1],x:nodeWidth+8};
  assert.deepEqual(route(nodes[0],"next",portAt(closeGate,"in"),closeGate),[portAt(nodes[0],"next"),portAt(closeGate,"in")]);
});
test("适合画面包含所有节点，滚轮与双指以指定屏幕位置为锚",()=>{
  const size={width:780,height:450},cam=fitCamera(graph.nodes,size);
  for(const n of graph.nodes){
    const start=toScreen(n,cam),end=toScreen({x:n.x+nodeWidth,y:n.y+nodeHeight(n)},cam);
    assert(start.x>=0&&start.y>=0&&end.x<=size.width&&end.y<=size.height);
  }
  const before={x:200,y:170},after={x:240,y:180},changed=zoomAt(cam,before,2,after);
  const a=toWorld(before,cam),b=toWorld(after,changed);
  assert(Math.abs(a.x-b.x)<1e-8&&Math.abs(a.y-b.y)<1e-8);
  const distant=[actor("west",-1_000_000,0),actor("east",1_000_000,0)];
  const entire=fitCamera(distant,size);
  assert(toScreen(distant[0],entire).x>=0 && toScreen({x:distant[1].x+nodeWidth,y:0},entire).x<=size.width);
});
test("端口连线区分两条判断分支，同一出口可接回路并单独断线",()=>{
  const yes={source:"gate",port:"yes",target:"a"} as const,no={...yes,port:"no"} as const;
  let g=setLink(setLink(graph,yes),no);assert.equal(links(g.nodes).length,2);
  assert.equal(setLink(g,no),g);
  const loop={...yes,target:"gate"};
  g=setLink(g,loop);assert.deepEqual(links(g.nodes),[yes,loop,no]);
  g=setLink(g,yes,true);assert.deepEqual(links(g.nodes),[loop,no]);
  assert.equal(setLink(g,yes,true),g);
  g=setLink(g,no,true);assert.equal(links(g.nodes).length,1);
  g=setLink(g,{source:"a",port:"next",target:"gate"});
  assert.deepEqual(links(removeNode(g,"gate").nodes),[]);assert.equal(removeNode(g,"a").entry,null);
});
test("回路和回退连线均有正交路径可选中，菱形角落的空白保持可平移",()=>{
  for(const port of ["yes","no"] as const){
    const points=route(gate,port,portAt(gate,"in"),gate);
    assert.deepEqual(points[0],portAt(gate,port));assert.deepEqual(points.at(-1),portAt(gate,"in"));
    const loop:Omit<Route,"points">={source:gate.id,port,target:gate.id};
    for(let i=1;i<points.length;i++){assert(points[i].x===points[i-1].x||points[i].y===points[i-1].y);assert.deepEqual(linkSelectionAt([{...loop,points}],points[i],1),loop);}
    assert(points.some(p=>p.y>gate.y+nodeHeight(gate)));
  }
  assert(!contains(gate,gate));assert(contains(gate,{x:gate.x+84,y:gate.y+50}));
  // Returns into one target may share the last track; returns into different targets keep apart.
  const first={...gate,id:"first",x:300,yes:"left"},second={...gate,id:"second",x:100,no:"other"};
  const paths=routedLinks([first,second,actor("left",-300,30),actor("other",-300,300)]);
  assert.equal(paths.length,2);
  assert(!overlap(paths[0].points,paths[1].points));
  for(const {points} of paths) for(let i=1;i<points.length;i++) assert(points[i].x===points[i-1].x||points[i].y===points[i-1].y);
});
test("新走线绕开中间的节点，交叉处横线跨过，每条线一个箭头",()=>{
  const a={...actor("a",0,0),next:["c"]},b=actor("b",300,-20),c=actor("c",600,0);
  const nodes=[a,b,c];
  const [path]=routedLinks(nodes);
  assert(!crosses(path.points,b));
  assert.deepEqual(path.points[0],portAt(a,"next"));
  assert.deepEqual(path.points.at(-1),portAt(c,"in"));
  const tangle=routedLinks([{...a,next:["c"]},{...actor("d",300,-200),next:["e"]},c,actor("e",300,200)]);
  const arrows=placeArrows(tangle);
  assert.equal(arrows.length,tangle.length);
  tangle.forEach((edge,i)=>assert(arrows[i]&&linkSelectionAt([edge],arrows[i]!,1)));
  const across=[{x:0,y:50},{x:200,y:50}],down=[{x:100,y:0},{x:100,y:100}];
  assert.deepEqual(routeHops([{points:across},{points:down}]),[[[100]],[[]]]);
});
test("点共用段选中经过该段的完整连线，点分支只选一条，反向拖动只断一条",()=>{
  const a={...actor("A",0,120),next:["B","C"]},b=actor("B",432,0),c=actor("C",432,240);
  const nodes=[a,b,c],routes=routedLinks(nodes),[ab,ac]=links(nodes);
  assert.deepEqual(linkSelectionAt(routes,{x:240,y:154},6),{links:[ab,ac]});
  assert.deepEqual(linkSelectionAt(routes,{x:386,y:34},6),ab);
  assert.deepEqual(linkSelectionAt(routes,{x:386,y:274},6),ac);
  assert.equal(linkSelectionAt(routes,{x:240,y:164},6),null);
  const disconnect=reverseLinkAt(links(nodes),nodes,"B",portAt(a,"next"),10);
  assert.deepEqual(disconnect,ab);
  assert.deepEqual(links(setLink({...graph,nodes,entry:"A"},disconnect!,true).nodes),[ac]);
});
test("只选点击位置实际重合的线，排除附近平行线、十字交叉以及仅在端点相接的线",()=>{
  const wire=(id:string,y:number,start:number,end:number):Route=>({source:id,port:"next",target:"dst",points:[{x:start,y},{x:end,y}]});
  const a=wire("A",20,0,100),b=wire("B",20,120,40),c=wire("C",24,0,120),d=wire("D",20,120,160);
  const vertical:Route={source:"V",port:"yes",target:"dst",points:[{x:60,y:0},{x:60,y:100}]};
  const routes=[a,b,c,d,vertical];
  const [ab,bb,cb,,vb]=routes.map(({source,port,target})=>({source,port,target}));
  assert.deepEqual(linkSelectionAt(routes,{x:12,y:20},6),ab);
  assert.deepEqual(linkSelectionAt(routes,{x:70,y:21},6),{links:[ab,bb]});
  assert.deepEqual(linkSelectionAt(routes,{x:70,y:23},6),cb);
  assert.deepEqual(linkSelectionAt(routes,{x:60,y:20},6),vb);
  assert.deepEqual(linkSelectionAt(routes,{x:120,y:20},6),bb);
});
// The vertical strokes of a drawing: vertical pieces at one x that overlap or touch are one stroke.
function strokes(routes:readonly {points:readonly RoutePoint[]}[]){
  const byX=new Map<number,[number,number][]>();
  for(const {points} of routes) for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i];
    if(a.x===b.x&&a.y!==b.y)(byX.get(a.x)??byX.set(a.x,[]).get(a.x)!).push([Math.min(a.y,b.y),Math.max(a.y,b.y)]);
  }
  let n=0;
  for(const list of byX.values()){list.sort((p,q)=>p[0]-q[0]);let end=-Infinity;for(const [lo,hi] of list){if(lo>end)n++;end=Math.max(end,hi);}}
  return n;
}
const linkKeys=(nodes:readonly FlowNode[])=>new Set(links(nodes).map(l=>l.source+"\n"+l.port+"\n"+l.target));
test("同一列间的竖线合股成主干，画出来的连通关系与真实连线一致",()=>{
  // The screenshot graph: both outlets feed the same three nodes, so all six links share one bus.
  const one={...actor("one",0,0),next:["mono","montage","events"]},two={...actor("two",0,240),next:["mono","montage","events"]};
  const right=[actor("montage",432,-24),actor("events",432,132),actor("mono",432,276)];
  const bus=routedLinks([one,two,...right]);
  assert.equal(strokes(bus),1);
  assert.deepEqual(tracedLinks(bus),linkKeys([one,two]));
  assert(routeHops(bus).flat(2).length===0);
  assert.equal(routeJunctions(bus).length,3);
  const arrows=placeArrows(bus);
  bus.forEach((link,i)=>{
    const last=link.points.at(-1)!,before=link.points.at(-2)!;
    assert(arrows[i]&&arrows[i]!.y===last.y&&arrows[i]!.x>before.x&&arrows[i]!.x<last.x&&arrows[i]!.dx===1,"the arrow sits on the stretch into the target");
    bus.forEach((other,j)=>{if(other.target===link.target)assert.deepEqual(arrows[j],arrows[i]);});
  });
  // One outlet also links outside the shared block: it gets its own track and the drawing still implies no 02 → mono.
  const partial=[one,{...two,next:["montage","events"]},...right];
  const split=routedLinks(partial);
  assert.equal(strokes(split),2);
  assert.deepEqual(tracedLinks(split),linkKeys(partial));
  assert.equal(new Set(routeHops(split).flat(2)).size,1);
  // A fan-out and a fan-in each take one trunk.
  const fan=routedLinks([{...actor("src",0,120),next:["a","b","c"]},actor("a",432,0),actor("b",432,132),actor("c",432,264)]);
  const gather=routedLinks([{...actor("a",0,0),next:["dst"]},{...actor("b",0,132),next:["dst"]},{...actor("c",0,264),next:["dst"]},actor("dst",432,132)]);
  assert.equal(strokes(fan),1);assert.equal(strokes(gather),1);
  // Lines that cannot share keep apart, and the two that must cross jump once.
  const cross=[{...actor("one",0,0),next:["low"]},{...actor("two",0,240),next:["high"]},actor("high",432,-24),actor("low",432,276)];
  const crossed=routedLinks(cross);
  assert.equal(strokes(crossed),2);
  assert.deepEqual(tracedLinks(crossed),linkKeys(cross));
  assert.equal(routeHops(crossed).flat(2).length,1);
});
test("连线在拐弯处汇合时画结点不画跨线弧，读回能发现画出来的假连线",()=>{
  const across=[{x:0,y:50},{x:200,y:50}],down=[{x:100,y:0},{x:100,y:100}],turn=[{x:100,y:0},{x:100,y:50},{x:200,y:50}];
  assert.deepEqual(routeHops([{points:across},{points:down}]),[[[100]],[[]]]);
  assert.deepEqual(routeHops([{points:across},{points:down},{points:turn}]),[[[]],[[]],[[],[]]]);
  assert.deepEqual(routeJunctions([{points:across},{points:down},{points:turn}]).map(j=>[j.x,j.y]),[[100,50]]);
  // A bus for {a, b} → {x, y} that a's own line to z runs straight through: b now seems to reach z.
  const drawn:Route[]=[
    {source:"a",port:"next",target:"x",points:[{x:0,y:20},{x:100,y:20},{x:100,y:0},{x:300,y:0}]},
    {source:"b",port:"next",target:"x",points:[{x:0,y:80},{x:100,y:80},{x:100,y:0},{x:300,y:0}]},
    {source:"a",port:"next",target:"y",points:[{x:0,y:20},{x:100,y:20},{x:100,y:60},{x:300,y:60}]},
    {source:"b",port:"next",target:"y",points:[{x:0,y:80},{x:100,y:80},{x:100,y:60},{x:300,y:60}]},
    {source:"a",port:"next",target:"z",points:[{x:0,y:20},{x:140,y:20},{x:140,y:120},{x:300,y:120}]},
  ];
  assert(tracedLinks(drawn).has("b\nnext\nz"));
});
test("改名或改任务说明不重算连线，移动、改类型或接线才重算",()=>{
  const linked=setLink(graph,{source:"gate",port:"yes",target:"a"});
  const key=routeSignature(linked.nodes);
  const typed=linked.nodes.map(n=>n.kind==="agent"?{...n,name:"改名",prompt:"新的任务说明"}:n);
  assert.equal(routeSignature(typed),key);
  assert.notEqual(routeSignature(linked.nodes.map(n=>n.id==="a"?{...n,x:n.x+24}:n)),key);
  assert.notEqual(routeSignature(setLink(linked,{source:"gate",port:"no",target:"a"}).nodes),key);
  assert.notEqual(routeSignature(graph.nodes),key);
});
