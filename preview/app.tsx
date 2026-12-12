/// <reference lib="dom" />
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Archive, Captions, Check, ChevronDown, ChevronRight, ChevronLeft, CircleAlert, CircleCheck, CircleDashed, CircleDot,
  CircleX, Clock, Diff, EllipsisVertical, EyeOff, Circle, Folder, GitBranch, GitMerge, GitPullRequest, Globe, Pin, Plus, Server, Settings, Settings2, Type,
  Cloud, Computer, Container, Cpu, ExternalLink, Laptop, Monitor, PcCase, Terminal, Trash2, ChevronUp, SlidersHorizontal, Route, Copy, Pencil, PinOff } from "lucide-react";
import type { PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import { SidebarFrame, SidebarRunSection, SidebarWorkspace } from "../client/sidebar-rows";
import { PreviewProjectIcon } from "./project-icon";
import { defaultDisplay, displaySchema, projectCatalog, type SidebarDisplay, type SidebarProject } from "../client/sidebar-display";
import { sidebarRunGroups, type RunGroupRow } from "../client/sidebar-runs";
import type { Badge, RunSummary } from "../shared/flow";
import { defaultSidebarStyle, migrateSidebarStyle, sidebarStyleControls, sidebarStyleSchema, type SidebarStyle } from "../client/sidebar-style";
import type { SidebarIcon } from "../client/sidebar-status";

import umbraIcon from "./umbra.png";

type Colors = PluginTheme["colors"];
const light: Colors = { surface0:"#ffffff",surface1:"#fafafa",surface2:"#f4f4f5",border:"#e4e4e7",foreground:"#1a1a1e",foregroundMuted:"#71717a",accent:"#20744a",accentForeground:"#ffffff",statusSuccess:"#3e704a",statusWarning:"#7b5d39",statusDanger:"#9d433b" };
const dark: Colors = { surface0:"#181b1a",surface1:"#1e2120",surface2:"#272a29",border:"#252b2a",foreground:"#fafafa",foregroundMuted:"#a1a5a4",accent:"#20744a",accentForeground:"#ffffff",statusSuccess:"#6cb17b",statusWarning:"#c09664",statusDanger:"#d8847b" };
type Sample = { name: string; project: string; status: WorkspaceIndicator; branch: string; identity: string; image?: string;
  native: [number, number]; aggregate: [number, number, number]; service?: string; background?: boolean; host?: string;
  run?: string; phase?: Badge["phase"]; waitingFor?: Badge["waitingFor"] };
const umbra = { project: "Umbra", identity: "remote:github.com/yunxee/umbra", image: umbraIcon, branch: "main" };
const fyp = { project: "FYP_VR", identity: "remote:github.com/yunxee/fyp_vr", branch: "main" };
const samples: Sample[] = [
  {...fyp, name:"迁移玩家资源分权", status:"needs_input", run:"fyp", phase:"waiting", waitingFor:"delivery", native:[212,18], aggregate:[212,18,1]},
  {...fyp, name:"座舱 · 操作件 做飞行杆与仪表座", status:"failed", run:"fyp", phase:"blocked", native:[0,0], aggregate:[0,0,0]},
  {...fyp, name:"中控 · 交互 选择、换样与确认", status:"running", run:"fyp", phase:"running", native:[40,6], aggregate:[40,6,0]},
  {...umbra, name:"迁移动画序列与 Blend 样例", status:"needs_input", run:"montage", phase:"done", waitingFor:"decision", native:[0,0], aggregate:[0,0,0]},
  {...umbra, name:"问题调查", status:"running", run:"input", phase:"running", native:[893,0], aggregate:[893,0,1]},
  {name:"Continue CoCoWorkbench project migration and sidebar", project:"CoCoWorkBench", branch:"main", service:"sidebar-preview",
    identity:"host:srv_K0F3JNpWsKx-:d:\\dev\\gitprojects\\cocoworkbench", status:"running", native:[0,0], aggregate:[0,0,0]},
  {...umbra, name:"来，我给你一个权限：你可以随意使用OMP的子代理", status:"done", native:[55700,939], aggregate:[55700,939,0]},
  {name:"Investigate why Paseo sessions rely on Computer Use", project:"Superbrain", identity:"host:srv_K0F3JNpWsKx-:d:\\superbrain", branch:"", status:"done", native:[0,0], aggregate:[0,0,0]},
  ...["3D美术", "框架开发", "地图", "Editor工具", "视觉特效", "UI & UX", "QA", "性能优化"].map((label): Sample =>
    ({...umbra, name: "【" + label + "】", status: "done", native: [0, 0], aggregate: [0, 0, 0]})),
  {...umbra, name:"后台验证", branch:"ci/check", status:"running", host:"Mac", background:true, native:[3,1], aggregate:[0,0,0]},
];
const started = (days: number) => new Date(Date.now() - days * 86400000).toISOString();
const progress = (done: number, running = 0, waiting = 0, blocked = 0) => ({ done, running, waiting, joining: 0, blocked });
const runs: RunSummary[] = [
  { id:"fyp", flow:"fyp", name:"FYP | Quest 3 导师试玩", status:"active", started:started(2), completed:2, total:8, decisions:1, waiting:1, blocked:1, progress:progress(2, 1, 1, 1) },
  { id:"montage", flow:"montage", name:"Umbra 全图 Tick Montage 迁移", status:"active", started:started(3), completed:1, total:3, decisions:1, waiting:1, urgent:"等你决定", progress:progress(1, 0, 1) },
  { id:"input", flow:"input", name:"技能输入干扰修复", status:"active", started:started(4), completed:2, total:4, decisions:0, progress:progress(2, 1) },
  { id:"sandbox", flow:"sandbox", name:"交付沙盒边界回归", status:"ready", started:started(5), completed:3, total:3, decisions:0, progress:progress(3) },
];
const badges: Badge[] = samples.filter(w => w.run).map(w => ({ agent: "agent-" + w.name, node: w.name, tag: runs.find(r => r.id === w.run)!.name,
  run: w.run!, round: 1, phase: w.phase!, action: "", workspace: w.name, ownWorkspace: true, ...(w.waitingFor && { waitingFor: w.waitingFor }) }));
const hosts = [{ key:"Laptop", name:"Laptop", online:true }, { key:"Mac", name:"Mac", online:true }];
const placements = [...new Map(samples.map(w => {
  const hostId = w.host || "Laptop", key = hostId + "/" + w.project;
  return [key, { key, hostId, name:w.project, identity:w.identity }] as const;
})).values(), { key:"Laptop/Tidewind", name:"Tidewind", hostId:"Laptop", identity:"tidewind" }];
const renderProjectIcon = (p: SidebarProject, size?: number) => <PreviewProjectIcon name={p.name} identity={p.placements[0].identity!} image={p.name === "Umbra" ? umbraIcon : null} size={size}/>;
const icons = { Archive, Captions, Check, ChevronDown, ChevronRight, ChevronLeft, CircleAlert, CircleCheck, CircleDashed, CircleDot,
  CircleX, Clock, Diff, EllipsisVertical, EyeOff, Circle, Folder, GitBranch, GitMerge, GitPullRequest, Globe, Pin, Plus, Server, Settings, Settings2, Type,
  Cloud, Computer, Container, Cpu, ExternalLink, Laptop, Monitor, PcCase, Terminal, Trash2, ChevronUp, SlidersHorizontal, Route, Copy, Pencil, PinOff };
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
  const [folds, setFolds] = useState<Record<string, boolean>>({}), [more, setMore] = useState<string[]>([]);
  const [selected, select] = useState<string>(samples[0].name);
  const [names, setNames] = useState<Record<string, string>>({}), [pinned, setPinned] = useState<string[]>([]), [archived, setArchived] = useState<string[]>([]);
  const projects = projectCatalog(placements);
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
  const projectKey = (w: Sample) => projects.find(p => p.placements.some(x => x.key === (w.host || "Laptop") + "/" + w.project))?.key;
  const shown = samples.filter(w => !archived.includes(w.name) && (display.background || !w.background)
    && (!display.hostFilters.length || display.hostFilters.includes(w.host || "Laptop"))
    && (!display.projectFilters.length || display.projectFilters.includes(projectKey(w) ?? "")));
  const groups = sidebarRunGroups(shown.map((w, order) => ({ key: w.name, hostId: w.host || "Laptop", id: w.name, status: w.status, order })),
    [{ host: "Laptop", badges }], [{ host: "Laptop", runs }], { titleOnly: !display.projectFilters.length });
  const json = JSON.stringify(style, null, 2);
  const set = <K extends keyof SidebarStyle>(key: K, value: SidebarStyle[K]) => setStyle(old => ({...old, [key]:value}));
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
      <div className="intro"><h1>侧栏样式</h1><p>按运行分组的 Flow 侧栏，拖动滑块对照字号与留白。</p></div>
      <div className="layout">
        <section className="preview-region" aria-label="侧栏预览">
          <div className="preview-toolbar"><h2>交互预览</h2><div className="theme-switch" aria-label="预览主题">{["light","dark"].map(key=>
            <button key={key} aria-pressed={theme===key} onClick={()=>setTheme(key)}>{key==="light"?"浅色":"深色"}</button>)}</div></div>
          <div className="stage">
            <article ref={stage} className="live-sidebar" style={{width,background:c.surface0}}>
              <SidebarFrame colors={c} Icon={PreviewIcon} style={style} display={display} onDisplay={changeDisplay} hosts={hosts} projects={projects} renderProjectIcon={renderProjectIcon} compact={actualWidth < 300}
                onSettings={()=>{form.current?.scrollIntoView({block:"nearest"}); form.current?.focus();}}>
                {groups.map(group => <SidebarRunSection key={group.key} group={group} active={selected}
                  collapsed={folds[group.key] ?? group.finished} more={more.includes(group.key)}
                  onFold={value => setFolds(old => ({ ...old, [group.key]: value }))}
                  onMore={() => setMore(old => old.includes(group.key) ? old.filter(k => k !== group.key) : [...old, group.key])}
                  renderRow={(row: RunGroupRow) => {
                    const w = samples.find(s => s.name === row.key)!;
                    const counts = mode === "aggregate" ? {added:w.aggregate[0],deleted:w.aggregate[1],commits:w.aggregate[2]} :
                      w.native.some(Boolean) ? {added:w.native[0],deleted:w.native[1]} : null;
                    const name = names[w.name] || w.name;
                    return <SidebarWorkspace key={w.name} name={name} timestamp={new Date(sampleTime - samples.indexOf(w) * 900000).toISOString()}
                      metadata={{ project:w.project, branch:w.branch, host:{label:w.host || "Laptop"},
                      request:w.background ? { number:12, merged:false, closed:false } : undefined, ci:w.background ? { state:"running", label:"2/3" } : undefined,
                      service:w.service ? { name:w.service, health:"healthy" } : null }} icon={<PreviewProjectIcon name={w.project} identity={w.identity} image={w.image}/>} status={w.status} counts={counts}
                      flowState={row.flowState} expandable={false} expanded={false} selected={selected===w.name}
                      onToggle={()=>select(w.name)} onOpen={()=>{ select(w.name); setMessage("示例工作区 · "+name+(row.badge?" · 节点 Agent 与 Flow 任务":"")); }}
                      actions={{pinned:pinned.includes(w.name), pin:async()=>setPinned(prev=>prev.includes(w.name)?prev.filter(v=>v!==w.name):[...prev,w.name]),
                        rename:async title=>setNames(prev=>({...prev,[w.name]:title})), copy:async()=>{await navigator.clipboard.writeText(w.project);},
                        archive:async()=>setArchived(prev=>[...prev,w.name])}}/>;
                  }}/>)}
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
              <option value="aggregate">COCO.json · 聚合 Commit</option><option value="native">无配置 · Paseo 原生 diff</option></select></label>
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
