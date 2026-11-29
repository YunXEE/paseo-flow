/// <reference lib="dom" />
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Archive, Captions, Check, ChevronDown, ChevronRight, ChevronLeft, CircleAlert, CircleCheck, CircleDashed, CircleDot,
  CircleX, Clock, Diff, EllipsisVertical, EyeOff, Circle, Folder, GitBranch, GitMerge, GitPullRequest, Globe, Pin, Plus, Server, Settings, Settings2, Type,
  Cloud, Computer, Container, Cpu, ExternalLink, Laptop, Monitor, PcCase, Terminal, Trash2 } from "lucide-react";
import type { PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import { SidebarAgent, SidebarFrame, SidebarWorkspace } from "../client/sidebar-rows";
import { ProjectImage, SidebarDirectory } from "../client/sidebar-directory";
import { defaultDisplay, displaySchema, projectCatalog, sidebarSections, type SidebarDisplay, type SidebarProject } from "../client/sidebar-display";
import { defaultSidebarStyle, migrateSidebarStyle, sidebarStyleControls, sidebarStyleSchema, type SidebarStyle } from "../client/sidebar-style";
import type { SidebarIcon, RowState } from "../client/sidebar-status";

import umbraIcon from "./umbra.png";

type Colors = PluginTheme["colors"];
const light: Colors = { surface0:"#ffffff",surface1:"#fafafa",surface2:"#f4f4f5",border:"#e4e4e7",foreground:"#1a1a1e",foregroundMuted:"#71717a",accent:"#20744a",accentForeground:"#ffffff",statusSuccess:"#3e704a",statusWarning:"#7b5d39",statusDanger:"#9d433b" };
const dark: Colors = { surface0:"#181b1a",surface1:"#1e2120",surface2:"#272a29",border:"#252b2a",foreground:"#fafafa",foregroundMuted:"#a1a5a4",accent:"#20744a",accentForeground:"#ffffff",statusSuccess:"#6cb17b",statusWarning:"#c09664",statusDanger:"#d8847b" };
type SampleAgent = { name: string; tag?: string; round?: number; activity: RowState; flowState?: RowState; added: number; deleted: number; commits: number };
type Sample = { name: string; project: string; status: WorkspaceIndicator; branch: string; identity: string; image?: string;
  native: [number, number]; aggregate: [number, number, number]; agents?: SampleAgent[]; service?: string; background?: boolean; host?: string };
const umbra = { project: "Umbra", identity: "remote:github.com/yunxee/umbra", image: umbraIcon, branch: "main" };
const samples: Sample[] = [
  {name:"Continue CoCoWorkbench project migration and sidebar", project:"CoCoWorkBench", branch:"main", service:"sidebar-preview",
    identity:"host:srv_K0F3JNpWsKx-:d:\\dev\\gitprojects\\cocoworkbench", status:"running", native:[0,0], aggregate:[0,0,0]},
  {...umbra, name:"来，我给你一个权限：你可以随意使用OMP的子代理", status:"done", native:[55700,939], aggregate:[55700,939,0]},
  {name:"Investigate why Paseo sessions rely on Computer Use", project:"Superbrain", identity:"host:srv_K0F3JNpWsKx-:d:\\superbrain", branch:"", status:"done", native:[0,0], aggregate:[0,0,0]},
  {...umbra, name:"【玩法开发】", status:"done", native:[48,12], aggregate:[976,3,3], agents:[
    {name:"问题调查", tag:"技能输入干扰修复", round:3, activity:{state:"运行中",status:"running"}, flowState:{state:"已完成",status:"done"}, added:893, deleted:0, commits:1},
    {name:"验证输入仲裁", tag:"技能输入干扰修复", round:3, activity:{state:"运行中",status:"running"}, flowState:{state:"进行中",status:"running"}, added:65, deleted:0, commits:1},
    {name:"核对 Agents.md 与项目文档，整理本轮需要更新的操作说明", activity:{state:"空闲",status:"idle"}, added:18, deleted:3, commits:1},
  ]},
  {...umbra, name:"【动画系统】", status:"done", native:[8,4], aggregate:[18,6,1], agents:[
    {name:"确认过渡姿态", tag:"动作衔接", round:2, activity:{state:"空闲",status:"idle"}, flowState:{state:"阻断",status:"needs_input"}, added:18, deleted:6, commits:1},
  ]},
  ...["框架开发", "地图", "Editor工具", "视觉特效", "UI & UX", "QA", "性能优化"].map((label): Sample =>
    ({...umbra, name: "【" + label + "】", status: "done", native: [0, 0], aggregate: [0, 0, 0], agents: []})),
  {...umbra, name:"后台验证", branch:"ci/check", status:"running", host:"Mac", background:true, native:[3,1], aggregate:[0,0,0]},
];
const hosts = [{ key:"Laptop", name:"Laptop", online:true }, { key:"Mac", name:"Mac", online:true }];
const placements = [...new Map(samples.map(w => {
  const hostId = w.host || "Laptop", key = hostId + "/" + w.project;
  return [key, { key, hostId, name:w.project, identity:w.identity }] as const;
})).values(), { key:"Laptop/Tidewind", name:"Tidewind", hostId:"Laptop", identity:"tidewind" }];
const renderProjectIcon = (p: SidebarProject, size?: number) => <ProjectImage name={p.name} identity={p.placements[0].identity!} image={p.name === "Umbra" ? umbraIcon : null} size={size}/>;
const icons = { Archive, Captions, Check, ChevronDown, ChevronRight, ChevronLeft, CircleAlert, CircleCheck, CircleDashed, CircleDot,
  CircleX, Clock, Diff, EllipsisVertical, EyeOff, Circle, Folder, GitBranch, GitMerge, GitPullRequest, Globe, Pin, Plus, Server, Settings, Settings2, Type,
  Cloud, Computer, Container, Cpu, ExternalLink, Laptop, Monitor, PcCase, Terminal, Trash2 };
const PreviewIcon: SidebarIcon = ({name, size, color}) => {
  const Glyph = icons[name || "Circle"];
  return <Glyph size={size} color={color} aria-hidden="true"/>;
};
const styleKey = "coco.sidebar.preview.v3";
const displayKey = "coco.sidebar.preview.display.v1";
function readDisplay() {
  try { return displaySchema.parse(JSON.parse(localStorage.getItem(displayKey) ?? "{}")); } catch { return defaultDisplay; }
}
const sampleTime = Date.now();
function readDraft(): SidebarStyle {
  try {
    const saved = localStorage.getItem(styleKey);
    if (saved !== null) return sidebarStyleSchema.parse(JSON.parse(saved));
    const previous = localStorage.getItem("coco.sidebar.preview.v2");
    if (previous !== null) return migrateSidebarStyle(JSON.parse(previous), 2);
    return migrateSidebarStyle(JSON.parse(localStorage.getItem("coco.sidebar.preview.v1") ?? "{}"));
  }
  catch { return defaultSidebarStyle; }
}
function Slider({ name, value, min, max, change }: {name:string;value:number;min:number;max:number;change:(n:number)=>void}) {
  return <label className="slider"><span>{name}</span><output>{value} <small>px</small></output>
    <input type="range" aria-label={name} min={min} max={max} value={value} onChange={e => change(e.currentTarget.valueAsNumber)}/>
  </label>;
}
function App() {
  const [style, setStyle] = useState(readDraft), [width, setWidth] = useState(402);
  const [theme, setTheme] = useState("dark"), [mode, setMode] = useState("aggregate");
  const [display, setDisplay] = useState(readDisplay);
  const changeDisplay = (patch: Partial<SidebarDisplay>) => setDisplay(prev => ({ ...prev, ...patch }));
  useEffect(() => { try { localStorage.setItem(displayKey, JSON.stringify(display)); } catch { /* File preview can run without persistence. */ } }, [display]);
  const [expanded, setExpanded] = useState<string[]>(["【玩法开发】"]);
  const [selected, select] = useState<string>(samples[0].name), [agent, selectAgent] = useState("");
  const [names, setNames] = useState<Record<string, string>>({}), [pinned, setPinned] = useState<string[]>([]), [archived, setArchived] = useState<string[]>([]);
  const [removedPlacements, setRemovedPlacements] = useState<string[]>([]);
  const projects = projectCatalog(placements.filter(p => !removedPlacements.includes(p.key)));
  const [message, setMessage] = useState(""), [feedback, setFeedback] = useState("");
  const form = useRef<HTMLElement>(null), stage = useRef<HTMLElement>(null);
  const [actualWidth, setActualWidth] = useState(width);
  useEffect(() => {
    try { localStorage.setItem(styleKey, JSON.stringify(style)); } catch { /* Export also works for file URLs without storage. */ }
    setFeedback("");
  }, [style]);
  useEffect(() => {
    if (!stage.current) return;
    const observer = new ResizeObserver(([entry]) => setActualWidth(Math.round(entry.contentRect.width)));
    observer.observe(stage.current); return () => observer.disconnect();
  }, []);
  const c = theme === "light" ? light : dark;
  const rows = samples.map((w, i) => ({ key:w.name, name:names[w.name] || w.name, hostId:w.host || "Laptop",
    placement:(w.host || "Laptop") + "/" + w.project, status:w.status, background:w.background,
    created:new Date(sampleTime - (i + 1) * 3600000).toISOString(), prompt:new Date(sampleTime - (i === 4 ? 1 : i + 1) * 900000).toISOString(),
    statusAt:new Date(sampleTime - (i + 1) * 900000).toISOString(),
    pinned:pinned.includes(w.name) ? new Date(sampleTime).toISOString() : null })).filter(w => !archived.includes(w.key));
  const sections = sidebarSections(projects, rows, display);
  const json = JSON.stringify(style, null, 2);
  const set = <K extends keyof SidebarStyle>(key: K, value: SidebarStyle[K]) => setStyle(old => ({...old, [key]:value}));
  const toggle = (name:string) => setExpanded(old => old.includes(name) ? old.filter(v=>v!==name) : [...old,name]);
  const jsonField = useRef<HTMLTextAreaElement>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(json); setFeedback("已复制样式 JSON");
    } catch {
      jsonField.current?.focus(); jsonField.current?.select();
      let copied = false;
      try { copied = document.execCommand("copy"); } catch { /* Sandboxed file panels can still select the JSON. */ }
      setFeedback(copied ? "已复制样式 JSON" : "已选中 JSON，可按 Ctrl/Cmd+C 复制");
    }
  }
  return <>
    <header className="appbar"><div className="bar-inner"><span className="brand-mark" aria-hidden="true"><i/><i/></span>
      <b>Flow</b><span className="bar-divider"/><span>侧栏调样</span></div></header>
    <main className="lab">
      <div className="intro"><h1>侧栏样式</h1><p>展开工作区查看会话，拖动滑块对照字号与留白。</p></div>
      <div className="layout">
        <section className="preview-region" aria-label="侧栏预览">
          <div className="preview-toolbar"><h2>交互预览</h2><div className="theme-switch" aria-label="预览主题">{["light","dark"].map(key=>
            <button key={key} aria-pressed={theme===key} onClick={()=>setTheme(key)}>{key==="light"?"浅色":"深色"}</button>)}</div></div>
          <div className="stage">
            <article ref={stage} className="live-sidebar" style={{width,background:c.surface0}}>
              <SidebarFrame colors={c} Icon={PreviewIcon} style={style} display={display} onDisplay={changeDisplay} hosts={hosts} projects={projects} renderProjectIcon={renderProjectIcon} compact={actualWidth < 300}
                onWorkbench={()=>setMessage("示例导航 · 正在运行的 Flow / Flow 库")}
                onSettings={()=>{form.current?.scrollIntoView({block:"nearest"}); form.current?.focus();}}>
                <SidebarDirectory sections={sections} onDisplay={changeDisplay}
                  renderIcon={renderProjectIcon}
                  projectActions={project => ({
                    scope: project.placements.map(p => p.hostId).join("、"),
                    openInNewWindow: () => setMessage("示例导航 · " + project.name + " · 新窗口"),
                    openInFileManager: () => setMessage("示例导航 · " + project.name + " · 文件夹"),
                    remove: async () => setRemovedPlacements(old => [...old, ...project.placements.map(p => p.key)]),
                  })}
                  onCreate={p => () => setMessage("示例导航 · " + p.name + " · 新建工作区")}
                  renderRow={(row, inProject, moves) => {
                      const w = samples.find(s => s.name === row.key)!;
                      const taskCount = mode !== "native" ? w.agents?.length : undefined;
                      const expandable = !!taskCount;
                      const counts = mode === "aggregate" && taskCount !== undefined ? {added:w.aggregate[0],deleted:w.aggregate[1],commits:w.aggregate[2]} :
                        w.native.some(Boolean) ? {added:w.native[0],deleted:w.native[1]} : null;
                      const name = names[w.name] || w.name;
                      return <SidebarWorkspace key={w.name} name={name} inProject={inProject} timestamp={row.statusAt}
                        metadata={{ project:w.project, branch:w.branch, host:{label:row.hostId},
                        request:w.background ? { number:12, merged:false, closed:false } : undefined, ci:w.background ? { state:"running", label:"2/3" } : undefined,
                        service:w.service ? { name:w.service, health:"healthy" } : null }} identity={w.identity} image={w.image} status={w.status} counts={counts} taskCount={taskCount}
                        expandable={expandable} expanded={expanded.includes(w.name)} selected={selected===w.name && (!agent || !expandable || !expanded.includes(w.name))}
                        onToggle={()=>toggle(w.name)} onOpen={()=>{
                          select(w.name); selectAgent("");
                          if (expandable) setExpanded(old=>old.includes(w.name) ? old : [...old,w.name]);
                          setMessage("示例工作区 · "+name+(taskCount===0?" · 新建标签页":""));
                        }}
                        actions={{moves, pinned:pinned.includes(w.name), pin:async()=>setPinned(prev=>prev.includes(w.name)?prev.filter(v=>v!==w.name):[...prev,w.name]),
                          rename:async title=>setNames(prev=>({...prev,[w.name]:title})), copy:async()=>{await navigator.clipboard.writeText(w.project);},
                          archive:async()=>setArchived(prev=>[...prev,w.name])}}>
                        {w.agents?.map((a,i)=><SidebarAgent key={a.name} name={a.name} tag={a.tag} round={a.round} activity={a.activity} flowState={a.flowState}
                          last={i===w.agents!.length-1} counts={mode==="aggregate"?{added:a.added,deleted:a.deleted,commits:a.commits}:null}
                          selected={agent===a.name} onOpen={()=>{select(w.name);selectAgent(a.name);setMessage("示例会话 · "+a.name+(a.tag?" / 运行图与节点记录":""));}}
                          onRun={a.tag?()=>setMessage("示例 Flow · "+a.tag+" / 群聊"):undefined}/>)}
                      </SidebarWorkspace>;
                  }}/>
              </SidebarFrame>
            </article>
          </div>
          <div className="stage-caption"><span role="status">{message || "示例数据"}</span><span>{actualWidth} px</span></div>
        </section>
        <aside className="inspector" ref={form} tabIndex={-1} aria-label="样式参数">
          <div className="inspector-title"><h2>样式参数</h2><button className="reset" onClick={()=>setStyle({...defaultSidebarStyle})}>重置样式</button></div>
          <div className="control-grid">{sidebarStyleControls.map(v=><Slider key={v.key} name={v.name} min={v.min} max={v.max} value={style[v.key]} change={n=>set(v.key,n)}/>)}</div>
          <div className="accent-row"><label htmlFor="accent">强调色</label><input id="accent" type="color" value={style.accent??c.accent} onChange={e=>set("accent",e.currentTarget.value)}/>
            <button className="tone-reset" aria-pressed={!style.accent} onClick={()=>set("accent",null)}>跟随主题</button></div>
          <div className="scenario"><h3>预览条件</h3>
            <label className="mode-select">仓库配置<select value={mode} onChange={e=>{setMode(e.currentTarget.value);setMessage("");}}>
              <option value="aggregate">COCO.json · 聚合 Commit</option><option value="workspace">COCO.json · 仅展开会话</option><option value="native">无配置 · Paseo 原生 diff</option></select></label>
            <Slider name="预览宽度" min={250} max={480} value={width} change={setWidth}/>
          </div>
          <div className="export"><h3>应用到 Flow</h3><p>在工作台侧栏的「显示偏好 → 侧栏样式」中可直接调节，也可导入下方 JSON。</p>
            <textarea aria-label="样式 JSON" ref={jsonField} value={json} readOnly spellCheck={false}/>
            <button className="copy" onClick={()=>void copy()}>复制样式 JSON <span aria-hidden="true">↗</span></button>
            {feedback&&<small role="status">{feedback}</small>}
          </div>
        </aside>
      </div>
    </main>
  </>;
}
createRoot(document.getElementById("root")!).render(<App/>);
