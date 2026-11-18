// Desktop/browser presentation adapter. Native clients never touch browser globals.
// React-owned children stay intact: hide their diff container and insert a sibling, then restore on cleanup.
import { formatBytes } from "../shared/changes";
import type { PillToken } from "./pill-model";
import type { Point } from "./flow-geometry";
import type { FlowNode } from "../shared/flow";

type Style = { getPropertyValue(name: string): string; setProperty(name: string, value: string): void; removeProperty(name: string): void };
type Element = { textContent: string | null; children: ArrayLike<Element>; parentElement: Element | null; style: Style;
  getAttribute(name: string): string | null; setAttribute(name: string, value: string): void;
  querySelectorAll(selector: string): ArrayLike<Element>; appendChild(child: Element): unknown; insertBefore(child: Element, before: Element | null): unknown; remove(): void };
type Doc = { body: Element; querySelectorAll(selector: string): ArrayLike<Element>; createElement(tag: string): Element };
type Observer = { observe(node: Element, options: { childList: boolean; subtree: boolean }): void; disconnect(): void };
type ObserverConstructor = new (callback: () => void) => Observer;
declare const document: Doc;
declare const MutationObserver: ObserverConstructor;
export type SidebarStat = { id: string; name?: string; codeAdded: number; codeDeleted: number; binaryFiles: number; binaryAdded: number; binaryDeleted: number; binaryEdited: number; binaryBefore: number | null; binaryAfter: number | null; unpushed: number; error: string | null };
export type SidebarColors = { foreground: string; foregroundMuted: string; statusSuccess: string; statusDanger: string };
export type SidebarBridge = { update(items: SidebarStat[]): void; dispose(): void };
/** Measure the textarea itself so wrapped lines use the same font, padding and width as the caret. */
export function fitDescriptionInput(platform:string,view:unknown):void {
  if(platform!=="web"||!view)return;
  const input=view as {style:Style;scrollHeight:number;offsetHeight:number;clientHeight:number};
  input.style.setProperty("overflow-y","hidden");
  input.style.setProperty("field-sizing","content");
  if(input.style.getPropertyValue("field-sizing")==="content")return;
  input.style.setProperty("height","auto");
  input.style.setProperty("height",Math.ceil(input.scrollHeight+input.offsetHeight-input.clientHeight)+"px");
}
const attribute = "data-categorized-changes";
// Explicit user-selected colors; addition/deletion reuse the native status colors.
export const binaryLabelColor = "#C4B5FD";
function count(n: number): string { return n < 1000 ? String(n) : `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`; }
function originalDiff(row: Element): Element | null {
  for (const child of Array.from(row.querySelectorAll("*"))) {
    if (child.children.length || !/^\+\s*\d[\d.,]*[kmb]?$/i.test(child.textContent?.trim() ?? "")) continue;
    const parent = child.parentElement;
    if (parent && !parent.getAttribute(attribute) && Array.from(parent.children).some((sibling) => /^[-−]\s*\d[\d.,]*[kmb]?$/i.test(sibling.textContent?.trim() ?? ""))) return parent;
  }
  return null;
}
function titleTrailingSlot(row: Element, name?: string): Element | null {
  if (!name) return null;
  for (const text of Array.from(row.querySelectorAll("*"))) {
    if (text.textContent?.trim() !== name.trim() || Array.from(text.children).some((child) => child.textContent?.trim() === name.trim())) continue;
    // Text may contain nested spans. The title row's second child is rowRight,
    // outside the native trailing base that fades out for shortcut hints/menus.
    for (let title = text; title.parentElement && title.parentElement !== row; title = title.parentElement) {
      const header = title.parentElement;
      if (header.children.length === 2 && header.children[0] === title) return header.children[1];
      if (header.textContent?.trim() !== name.trim()) break;
    }
  }
  return null;
}
export function adaptNativeSidebar(platform: string, hostId: string, colors: SidebarColors, onVisible: (ids: string[]) => void,
  environment?: { document: Doc; Observer: ObserverConstructor }): SidebarBridge {
  const noop: SidebarBridge = { update() {}, dispose() {} };
  if (platform !== "web") return noop;
  const doc = environment?.document ?? (typeof document === "undefined" ? null : document);
  const ObserverType = environment?.Observer ?? (typeof MutationObserver === "undefined" ? null : MutationObserver);
  if (!doc || !ObserverType) return noop;
  let values = new Map<string, SidebarStat>(), timer: ReturnType<typeof setTimeout> | null = null, disposed = false, visibleKey = "";
  const applied = new Map<Element, { original: Element | null; parent: Element; replacement: Element; display: string; fingerprint: string }>();
  const restore = (row: Element) => {
    const previous = applied.get(row); if (!previous) return;
    if (previous.original) { if (previous.display) previous.original.style.setProperty("display", previous.display); else previous.original.style.removeProperty("display"); }
    previous.replacement.remove(); applied.delete(row);
  };
  function render() {
    if (disposed || !doc) return;
    const prefix = `sidebar-workspace-row-${hostId}:`, flowSlot = `flow-workspace-changes-${hostId}:`;
    const visible = new Set<string>(), connected = new Set<Element>();
    for (const row of Array.from(doc.querySelectorAll('[data-testid^="sidebar-workspace-row-"],[data-testid^="flow-workspace-changes-"]'))) {
      const testId = row.getAttribute("data-testid") ?? "";
      const isFlowSlot = testId.startsWith(flowSlot);
      if (!isFlowSlot && !testId.startsWith(prefix)) continue;
      connected.add(row);
      const id = testId.slice(isFlowSlot ? flowSlot.length : prefix.length); visible.add(id);
      const value = values.get(id), original = isFlowSlot ? null : originalDiff(row);
      const parent = isFlowSlot ? row : titleTrailingSlot(row, value?.name) ?? original?.parentElement;
      if (!value || value.error || !parent) { restore(row); continue; }
      let entry = applied.get(row);
      if (entry && (entry.original !== original || entry.parent !== parent)) { restore(row); entry = undefined; }
      if (!entry) {
        const replacement = doc.createElement("div"); replacement.setAttribute(attribute, id);
        for (const [key, val] of Object.entries({ display: "inline-flex", "flex-direction": "row", "flex-wrap": "nowrap", "align-items": "center", gap: "3px", "flex-shrink": "0", "font-size": "11px", "line-height": "20px", height: "20px", "white-space": "nowrap", color: colors.foregroundMuted })) replacement.style.setProperty(key, val);
        entry = { original, parent, replacement, display: original?.style.getPropertyValue("display") ?? "", fingerprint: "" };
        // Leave the native trailing action slot at the right edge for its
        // shortcut badge and menu. Never inherit its hidden-base opacity.
        parent.insertBefore(replacement, parent.children[0] ?? null); applied.set(row, entry);
      }
      const fingerprint = JSON.stringify(value);
      if (fingerprint !== entry.fingerprint) {
        for (const child of Array.from(entry.replacement.children)) child.remove();
        const tokens: Array<{ text: string; color: string; bold?: boolean }> = [];
        if (value.codeAdded || value.codeDeleted) tokens.push(
          { text: `+${count(value.codeAdded)}`, color: colors.statusSuccess },
          { text: `−${count(value.codeDeleted)}`, color: colors.statusDanger });
        if (value.binaryFiles) tokens.push({ text: "B:", color: binaryLabelColor, bold: true }, { text: String(value.binaryFiles), color: binaryLabelColor });
        if (!tokens.length) tokens.push({ text: "-", color: colors.foregroundMuted });
        tokens.forEach((token, index) => {
          const span = doc.createElement("span"); span.textContent = `${index ? " " : ""}${token.text}`;
          span.style.setProperty("color", token.color); if (token.bold) span.style.setProperty("font-weight", "700");
          entry!.replacement.appendChild(span);
        });
        entry.replacement.setAttribute("title", `未提交修改 + 已提交未 Push 的净变化\n代码 +${value.codeAdded} / -${value.codeDeleted} 行\n二进制 ${value.binaryFiles} 个：${formatBytes(value.binaryBefore)} → ${formatBytes(value.binaryAfter)}\n未 Push 提交 ${value.unpushed} 个\n具体文件增删改请查看分类更改面板`);
        entry.fingerprint = fingerprint;
      }
      if (original && original.style.getPropertyValue("display") !== "none") original.style.setProperty("display", "none");
    }
    for (const row of applied.keys()) if (!connected.has(row)) restore(row);
    const key = [...visible].sort().join("\0");
    if (key !== visibleKey) { visibleKey = key; onVisible([...visible]); }
  }
  const observer = new ObserverType(() => { if (!timer && !disposed) timer = setTimeout(() => { timer = null; render(); }, 120); });
  observer.observe(doc.body, { childList: true, subtree: true }); render();
  return {
    update(items) { values = new Map(items.map((item) => [item.id, item])); render(); },
    dispose() { disposed = true; observer.disconnect(); if (timer) clearTimeout(timer); for (const row of [...applied.keys()]) restore(row); },
  };
}

export type AgentPillBridge = { update(label: string | null, tokens: PillToken[]): void; dispose(): void };

// Desktop input stays on this particular canvas, including inside split-pane workspaces.
type CanvasTransfer = { types: ArrayLike<string>; effectAllowed: string; dropEffect: string;
  getData(type:string):string; setData(type:string,value:string):void };
type CanvasInputEvent = { pointerId:number; button:number; clientX:number; clientY:number; deltaY:number; deltaMode:number;
  key:string; repeat:boolean; ctrlKey:boolean; metaKey:boolean; shiftKey:boolean; dataTransfer?:CanvasTransfer;
  preventDefault():void; stopPropagation():void };
type CanvasElement = { style:Style; tabIndex:number; draggable:boolean; focus(options?:{preventScroll:boolean}):void;
  getBoundingClientRect():{left:number;top:number}; setPointerCapture(id:number):void;
  addEventListener(name:string,fn:(e:CanvasInputEvent)=>void,options?:{passive:boolean}):void;
  removeEventListener(name:string,fn:(e:CanvasInputEvent)=>void):void };
export interface CanvasInput {
  down(id:number,p:Point,pan:boolean):void; move(id:number,p:Point):void; up(id:number,p:Point):void;
  cancel():void; wheel(p:Point,delta:number):void; key(key:string,command:boolean,shift:boolean):boolean;
  drop(kind:FlowNode["kind"],p:Point):void;
}
const shapeFormat = "application/x-paseo-flow-shape";
// Scope pointer capture to this panel so a drag can continue over the canvas.
export function inspectorResizeInput(platform:string,view:unknown,read:()=>number,move:(width:number)=>void,finish:()=>void) {
  if(platform!=="web"||!view)return ()=>{};
  const el=view as CanvasElement;
  let drag:{id:number;x:number;width:number}|null=null;
  const handlers:Record<string,(e:CanvasInputEvent)=>void>={
    pointerdown(e){
      if(e.button!==0 || drag)return;
      e.preventDefault();el.focus({preventScroll:true});
      drag={id:e.pointerId,x:e.clientX,width:read()};el.setPointerCapture(e.pointerId);
    },
    pointermove(e){if(drag?.id===e.pointerId)move(drag.width+drag.x-e.clientX);},
    lostpointercapture(){if(drag){drag=null;finish();}},
    keydown(e){
      if(e.key!=="ArrowLeft"&&e.key!=="ArrowRight")return;
      e.preventDefault();move(read()+(e.key==="ArrowLeft"?24:-24));finish();
    },
  };
  el.tabIndex=0;el.style.setProperty("cursor","col-resize");el.style.setProperty("touch-action","none");
  for(const [name,handler] of Object.entries(handlers))el.addEventListener(name,handler);
  return ()=>{for(const [name,handler] of Object.entries(handlers))el.removeEventListener(name,handler);};
}
export function canvasDesktopInput(platform:string, view:unknown, current:()=>CanvasInput) {
  if (platform !== "web" || !view) return () => {};
  const el = view as CanvasElement;
  const oldTab = el.tabIndex, oldTouch = el.style.getPropertyValue("touch-action");
  const local = (e:CanvasInputEvent):Point => { const r=el.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top}; };
  const consume = (e:CanvasInputEvent) => {e.preventDefault();e.stopPropagation();};
  const active = new Set<number>();
  let space = false;
  const handlers: Record<string,(e:CanvasInputEvent)=>void> = {
    pointerdown(e) {
      if (e.button!==0 && e.button!==1) return;
      consume(e);el.focus({preventScroll:true});active.add(e.pointerId);el.setPointerCapture(e.pointerId);
      current().down(e.pointerId,local(e),space || e.button===1);
    },
    pointermove(e) {current().move(e.pointerId,local(e));},
    pointerup(e) {if (active.delete(e.pointerId)) current().up(e.pointerId,local(e));},
    lostpointercapture(e) {if (active.has(e.pointerId)) handlers.pointercancel(e);},
    pointercancel() {active.clear();current().cancel();},
    blur() {space=false;active.clear();current().cancel();},
    wheel(e) {consume(e);current().wheel(local(e),e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?400:1));},
    keydown(e) {
      if (e.key===" ") {space=true;consume(e);return;}
      if (current().key(e.key.toLowerCase(),e.ctrlKey||e.metaKey,e.shiftKey)) consume(e);
    },
    keyup(e) {if(e.key===" ") {space=false;consume(e);}},
    dragover(e) {
      if(!e.dataTransfer || !Array.from(e.dataTransfer.types).includes(shapeFormat)) return;
      consume(e);e.dataTransfer.dropEffect="copy";
    },
    drop(e) {
      const kind=e.dataTransfer?.getData(shapeFormat);
      if (kind!=="agent" && kind!=="human" && kind!=="metric") return;
      consume(e);el.focus({preventScroll:true});current().drop(kind,local(e));
    }
  };
  el.tabIndex=0;el.style.setProperty("touch-action","none");
  for (const [name,fn] of Object.entries(handlers)) el.addEventListener(name,fn,{passive:false});
  return ()=>{for(const [name,fn] of Object.entries(handlers)) el.removeEventListener(name,fn);
    el.tabIndex=oldTab;if(oldTouch)el.style.setProperty("touch-action",oldTouch);else el.style.removeProperty("touch-action");};
}
export function canvasPaletteDrag(platform:string,view:unknown,kind:FlowNode["kind"]) {
  if(platform!=="web" || !view)return ()=>{};
  const el=view as CanvasElement, previous=el.draggable;
  const start=(e:CanvasInputEvent)=>{if(e.dataTransfer){e.dataTransfer.effectAllowed="copy";e.dataTransfer.setData(shapeFormat,kind);}};
  el.draggable=true;el.addEventListener("dragstart",start);
  return ()=>{el.draggable=previous;el.removeEventListener("dragstart",start);};
}
// The official contribution owns the trigger, popover, routing and lifetime.
// On desktop/web, color its label and suppress only its own track's old Workspace pill.
export function adaptAgentComposerPill(platform: string, markerId: string, colors: SidebarColors,
  environment?: { document: Doc; Observer: ObserverConstructor }): AgentPillBridge {
  const noop: AgentPillBridge = { update() {}, dispose() {} };
  if (platform !== "web") return noop;
  const doc = environment?.document ?? (typeof document === "undefined" ? null : document);
  const ObserverType = environment?.Observer ?? (typeof MutationObserver === "undefined" ? null : MutationObserver);
  if (!doc || !ObserverType) return noop;
  let value: { label: string; tokens: PillToken[] } | null = null, timer: ReturnType<typeof setTimeout> | null = null, disposed = false;
  let entry: { button: Element; label: Element; display: string; buttonStyles: Record<string, string>; replacement: Element; fingerprint: string } | null = null;
  const hidden = new Map<Element, string>();
  const restoreStyle = (element: Element, display: string) => { if (display) element.style.setProperty("display", display); else element.style.removeProperty("display"); };
  function restore() {
    if (entry) {
      restoreStyle(entry.label, entry.display);
      for (const [key, val] of Object.entries(entry.buttonStyles)) { if (val) entry.button.style.setProperty(key, val); else entry.button.style.removeProperty(key); }
      entry.replacement.remove(); entry = null;
    }
    for (const [native, display] of hidden) restoreStyle(native, display);
    hidden.clear();
  }
  function render() {
    if (disposed || !doc) return;
    const marker = Array.from(doc.querySelectorAll('[data-testid^="categorized-agent-pill-"]')).find((node) => node.getAttribute("data-testid") === markerId);
    let button = marker?.parentElement ?? null;
    while (button && button.getAttribute("role") !== "button") button = button.parentElement;
    if (!value || !marker || !button) { restore(); return; }
    if (entry && (entry.button !== button || entry.label.parentElement !== button)) restore();
    const label = Array.from(button.children).find((node) => node !== entry?.replacement && node.textContent?.trim() === value!.label);
    if (!label) { restore(); return; }
    if (!entry) {
      const replacement = doc.createElement("div"); replacement.setAttribute("data-categorized-agent-stats", markerId);
      for (const [key, val] of Object.entries({ display: "inline-flex", "flex-direction": "row", "flex-wrap": "nowrap", "flex-shrink": "0", "align-items": "center", gap: "4px", "white-space": "nowrap", "pointer-events": "none", "font-size": "12px" })) replacement.style.setProperty(key, val);
      const buttonStyles = Object.fromEntries(["max-width", "flex-shrink", "width"].map((key) => [key, button!.style.getPropertyValue(key)]));
      entry = { button, label, display: label.style.getPropertyValue("display"), buttonStyles, replacement, fingerprint: "" };
      button.insertBefore(replacement, label);
    }
    // Host plugin buttons cap width at 160px. A colored single-line summary
    // must size its own border to its contents while retaining native height/padding.
    button.style.setProperty("max-width", "none");
    button.style.setProperty("flex-shrink", "0");
    button.style.setProperty("width", "max-content");
    const fingerprint = JSON.stringify(value);
    if (entry.fingerprint !== fingerprint) {
      for (const child of Array.from(entry.replacement.children)) child.remove();
      const tones = { added: colors.statusSuccess, deleted: colors.statusDanger, binary: binaryLabelColor, muted: colors.foregroundMuted };
      value.tokens.forEach((token, i) => {
        const span = doc.createElement("span"); span.textContent = `${i ? " " : ""}${token.text}`;
        span.style.setProperty("color", tones[token.tone]); if (token.bold) span.style.setProperty("font-weight", "700");
        entry!.replacement.appendChild(span);
      });
      entry.fingerprint = fingerprint;
    }
    label.style.setProperty("display", "none");
    // ComposerTrackBar renders its pills as siblings. Requiring a direct
    // sibling avoids hiding a diff pill in another pane or another host.
    let branch: Element | null = button;
    for (let depth = 0; branch?.parentElement && depth < 7; depth++, branch = branch.parentElement) {
      const natives = Array.from(branch.parentElement.children).filter((node) => node.getAttribute("data-testid") === "composer-diff-stat-pill");
      if (!natives.length) continue;
      for (const native of natives) {
        if (!hidden.has(native)) hidden.set(native, native.style.getPropertyValue("display"));
        native.style.setProperty("display", "none");
      }
      break;
    }
  }
  const observer = new ObserverType(() => { if (!timer && !disposed) timer = setTimeout(() => { timer = null; render(); }, 120); });
  observer.observe(doc.body, { childList: true, subtree: true });
  return {
    update(label, tokens) { value = label ? { label, tokens } : null; render(); },
    dispose() { disposed = true; observer.disconnect(); if (timer) clearTimeout(timer); restore(); },
  };
}
