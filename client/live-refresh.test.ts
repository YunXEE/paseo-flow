import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { FlowChangeFeed } from "./flow-change-feed";
import { observeWorkspaceGit } from "./git-refresh";
import { gitSnapshotCacheMs } from "../shared/changes";

test("two panels share one host feed, peer writes refresh badges, and other hosts keep their cache",t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const cache=new QueryClient(),feed=new FlowChangeFeed("win");
  const room=["flow-room","win","one"],otherRun=["flow-room","win","two"],mac=["flow-room","mac","one"];
  const index=["flow-index","win",null],badges=["flow-sidebar-badges","win"];
  const keys=[room,otherRun,mac,index,badges];
  const seed=()=>keys.forEach(key=>cache.setQueryData(key,1));
  const stale=()=>keys.map(key=>cache.getQueryState(key)?.isInvalidated);
  const off=feed.attach(cache),second=feed.attach(cache);
  seed();feed.changed({run:"one"});feed.changed({run:"one"});t.mock.timers.tick(100);
  assert.deepEqual(stale(),[true,false,false,true,true]);
  off();seed();feed.changed({run:"one",worker:true});t.mock.timers.tick(100);
  assert.deepEqual(stale(),[false,false,false,false,true]);
  second();seed();feed.changed({});t.mock.timers.tick(100);
  assert.deepEqual(stale(),[false,false,false,false,false]);
  feed.dispose();cache.clear();
});

test("a change of a run marks its 领航日志 stale at every length, and leaves other runs and hosts alone",t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const cache=new QueryClient(),feed=new FlowChangeFeed("win"),detach=feed.attach(cache);
  t.after(()=>{detach();feed.dispose();cache.clear();});
  const log=(host:string,run:string,limit=40)=>["flow-navigator-log",host,run,limit,"active","2026-12-30T01:00:00.000Z",2,true];
  const keys=[log("win","one"),log("win","one",160),log("win","two"),log("mac","one")];
  const stale=(event:Parameters<FlowChangeFeed["changed"]>[0])=>{
    keys.forEach(key=>cache.setQueryData(key,1));
    feed.changed(event);t.mock.timers.tick(100);
    return keys.map(key=>cache.getQueryState(key)?.isInvalidated);
  };
  assert.deepEqual(stale({run:"one"}),[true,true,false,false]);
  assert.deepEqual(stale({run:"one",worker:true}),[false,false,false,false]);
  assert.deepEqual(stale({}),[true,true,true,false]);
});

test("a Flow edit during the first fetch triggers one follow-up read of the edited run",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const cache=new QueryClient(),feed=new FlowChangeFeed("host"),key=["flow-room","host","r"];
  let reads=0,reply!:(v:string)=>void;
  const observer=new QueryObserver(cache,{queryKey:key,queryFn:()=>++reads===1?new Promise<string>(r=>{reply=r;}):"edited"});
  const detach=feed.attach(cache),stop=observer.subscribe(()=>{});
  t.after(()=>{stop();detach();feed.dispose();cache.clear();});
  feed.changed({run:"r"});t.mock.timers.tick(100);
  feed.changed({run:"r"});t.mock.timers.tick(100);
  assert.equal(reads,1);
  reply("initial");await new Promise<void>(r=>setImmediate(r));
  assert.equal(reads,2);assert.equal(cache.getQueryData(key),"edited");
});

test("shared native Git changes coalesce and invalidate only the workspace's mutable datasets",t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const cache=new QueryClient(),keys=[
    ["flow-node-changes","win","ws","run","node"],["flow-changes-summary","win","ws"],["flow-workspace-changes","win","ws"],
    ["flow-file-detail","win","ws",{path:"file",commit:null}],["flow-file-detail","win","ws",{path:"file",commit:"hash"}],
    ["flow-node-changes","mac","ws","run","node"],["flow-node-changes","win","another","run","node"],
  ];
  const seed=()=>keys.forEach(key=>cache.setQueryData(key,1));
  const stale=()=>keys.map(key=>cache.getQueryState(key)?.isInvalidated);
  const pane=observeWorkspaceGit(cache,"win","ws"),sidebar=observeWorkspaceGit(cache,"win","ws");
  const invalidate=t.mock.method(cache,"invalidateQueries");
  seed();pane.sample("main:0");sidebar.sample("main:0");pane.sample("main:1");sidebar.sample("main:2");
  t.mock.timers.tick(gitSnapshotCacheMs);assert.equal(invalidate.mock.callCount(),0);
  pane.dispose();t.mock.timers.tick(100);
  assert.equal(invalidate.mock.callCount(),1);assert.deepEqual(stale(),[true,true,true,true,false,false,false]);
  seed();sidebar.sample("main:3");sidebar.dispose();t.mock.timers.tick(60000);
  assert.deepEqual(stale(),[false,false,false,false,false,false,false]);
  cache.clear();
});
