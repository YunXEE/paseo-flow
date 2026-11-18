/// <reference lib="dom" />
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ChevronDown, ChevronRight, CircleAlert, CircleCheck, CircleDot, CircleX } from "lucide-react";
import type { PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import { SidebarAgent, SidebarFrame, SidebarGroup, SidebarWorkspace, type Grouping } from "../client/sidebar-rows";
import { defaultSidebarStyle, migrateSidebarStyle, sidebarStyleSchema, type SidebarStyle } from "../client/sidebar-style";
import { statusLabels, type SidebarIcon } from "../client/sidebar-status";

type Colors = PluginTheme["colors"];
const light: Colors = { surface0:"#ffffff",surface1:"#f1f3f1",surface2:"#e3eae7",border:"#dce2df",foreground:"#1d302c",foregroundMuted:"#586963",accent:"#136957",accentForeground:"#ffffff",statusSuccess:"#237254",statusWarning:"#93651a",statusDanger:"#b04745" };
const dark: Colors = { surface0:"#202826",surface1:"#2a3431",surface2:"#35423e",border:"#46534f",foreground:"#edf3ef",foregroundMuted:"#b7c4bd",accent:"#86d9bc",accentForeground:"#142c23",statusSuccess:"#86d3a8",statusWarning:"#efbf76",statusDanger:"#e69892" };
const samples = [
  { name:"【玩法开发】",project:"Umbra",branch:"dev",status:"running",native:[48,12],aggregate:[122,19,3,2],agent:"定位输入争抢",tag:"输入仲裁",round:3,phase:"进行中",action:"" },
  { name:"【动画系统】",project:"Umbra",branch:"dev",status:"needs_input",native:[8,4],aggregate:[18,6,2,1],agent:"确认过渡姿态",tag:"动作衔接",round:2,phase:"阻断",action:"选定预览" },
  { name:"【框架开发】",project:"CoCoFlow",branch:"main",status:"running",native:[14,3],aggregate:[62,7,0,1],agent:"追踪 Tick 顺序",tag:"Tick 调度",round:1,phase:"进行中",action:"" },
] as const;
const icons = { ChevronDown, ChevronRight, CircleAlert, CircleCheck, CircleDot, CircleX };
const PreviewIcon: SidebarIcon = ({name, size, color}) => {
  const Glyph = icons[name];
  return <Glyph size={size} color={color} aria-hidden="true"/>;
};
const controls = [
  {key:"fontSize",name:"字号",min:11,max:18}, {key:"padding",name:"行内留白",min:4,max:16},
  {key:"indent",name:"会话缩进",min:12,max:36}, {key:"radius",name:"圆角",min:0,max:16},
] as const;
const styleKey = "coco.sidebar.preview.v2";
function readDraft(): SidebarStyle {
  try {
    const saved = localStorage.getItem(styleKey);
    if (saved !== null) return sidebarStyleSchema.parse(JSON.parse(saved));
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
  const [style, setStyle] = useState(readDraft), [width, setWidth] = useState(426);
  const [theme, setTheme] = useState("light"), [mode, setMode] = useState("aggregate");
  const [grouping, setGrouping] = useState<Grouping>("status");
  const [expanded, setExpanded] = useState<string[]>([samples[0].name, samples[1].name]);
  const [selected, select] = useState<string>(samples[0].name), [agent, selectAgent] = useState("");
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
  const sections = grouping === "status" ? ["needs_input","running"] : ["Umbra","CoCoFlow"];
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
      <b>CoCoWorkbench</b><span className="bar-divider"/><span>侧栏调样</span></div></header>
    <main className="lab">
      <div className="intro"><h1>侧栏样式</h1><p>展开工作区查看会话，拖动滑块对照字号与留白。</p></div>
      <div className="layout">
        <section className="preview-region" aria-label="侧栏预览">
          <div className="preview-toolbar"><h2>交互预览</h2><div className="theme-switch" aria-label="预览主题">{["light","dark"].map(key=>
            <button key={key} aria-pressed={theme===key} onClick={()=>setTheme(key)}>{key==="light"?"浅色":"深色"}</button>)}</div></div>
          <div className="stage">
            <article ref={stage} className="live-sidebar" style={{width,background:c.surface0}}>
              <SidebarFrame colors={c} Icon={PreviewIcon} style={style} grouping={grouping} onGroup={setGrouping}
                onWorkbench={()=>setMessage("示例导航 · Flow 工作台")}
                onSettings={()=>{form.current?.scrollIntoView({block:"nearest"}); form.current?.focus();}}>
                {sections.map(key => {
                  const rows = samples.filter(w=>(grouping==="status"?w.status:w.project)===key);
                  const status = grouping === "status" ? key as WorkspaceIndicator : undefined;
                  return <SidebarGroup key={key} title={status ? statusLabels[status] : key} count={rows.length} status={status}>
                    {rows.map(w => <SidebarWorkspace key={w.name} name={w.name} detail={w.project+" · "+w.branch}
                      projectName={w.project} status={w.status}
                      expandable={mode!=="native"} expanded={expanded.includes(w.name)} selected={selected===w.name}
                      counts={mode==="aggregate" ? {added:w.aggregate[0],deleted:w.aggregate[1],binary:w.aggregate[2],commits:w.aggregate[3]} : {added:w.native[0],deleted:w.native[1]}}
                      onToggle={()=>toggle(w.name)} onOpen={()=>{select(w.name);selectAgent("");setMessage("示例工作区 · "+w.name);}}>
                      <SidebarAgent name={w.agent} tag={w.tag} round={w.round} state={w.phase} action={w.action}
                        selected={agent===w.agent} onOpen={()=>{select(w.name);selectAgent(w.agent);setMessage("示例会话 · "+w.agent);}}
                        onRun={()=>setMessage("示例 Flow · "+w.tag+(w.action?" / "+w.action:" / 群聊"))}/>
                    </SidebarWorkspace>)}
                  </SidebarGroup>;
                })}
              </SidebarFrame>
            </article>
          </div>
          <div className="stage-caption"><span role="status">{message || "示例数据"}</span><span>{actualWidth} px</span></div>
        </section>
        <aside className="inspector" ref={form} tabIndex={-1} aria-label="样式参数">
          <div className="inspector-title"><h2>样式参数</h2><button className="reset" onClick={()=>setStyle({...defaultSidebarStyle})}>重置样式</button></div>
          <div className="control-grid">{controls.map(v=><Slider key={v.key} name={v.name} min={v.min} max={v.max} value={style[v.key]} change={n=>set(v.key,n)}/>)}</div>
          <div className="accent-row"><label htmlFor="accent">强调色</label><input id="accent" type="color" value={style.accent??c.accent} onChange={e=>set("accent",e.currentTarget.value)}/>
            <button className="tone-reset" aria-pressed={!style.accent} onClick={()=>set("accent",null)}>跟随主题</button></div>
          <div className="scenario"><h3>预览条件</h3>
            <label className="mode-select">仓库配置<select value={mode} onChange={e=>{setMode(e.currentTarget.value);setMessage("");}}>
              <option value="aggregate">COCO.json · 聚合 Commit</option><option value="workspace">COCO.json · 仅展开会话</option><option value="native">无配置 · Paseo 原生 diff</option></select></label>
            <Slider name="预览宽度" min={250} max={480} value={width} change={setWidth}/>
          </div>
          <div className="export"><h3>应用到 CoCo工作台</h3><p>复制后，在工作台侧栏的「样式」中粘贴。</p>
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
