// Desktop/browser presentation adapter. Native clients never touch browser globals.
import type { PillToken } from "./pill-model";
import type { Point } from "./flow-geometry";
import type { FlowNode } from "../shared/flow";

type Style = { getPropertyValue(name: string): string; setProperty(name: string, value: string): void; removeProperty(name: string): void };
type Element = { textContent: string | null; children: ArrayLike<Element>; parentElement: Element | null; style: Style;
  getAttribute(name: string): string | null; setAttribute(name: string, value: string): void;
  querySelectorAll(selector: string): ArrayLike<Element>; appendChild(child: Element): unknown; insertBefore(child: Element, before: Element | null): unknown; remove(): void };
type Doc = { body: Element; createElement(tag: string): Element };
type Observer = { observe(node: Element, options: { childList: boolean; subtree: boolean }): void; disconnect(): void };
type ObserverConstructor = new (callback: () => void) => Observer;
declare const document: Doc;
declare const MutationObserver: ObserverConstructor;
export type SidebarColors = { foreground: string; foregroundMuted: string; statusSuccess: string; statusDanger: string };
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
// Explicit user-selected colors; addition/deletion reuse the native status colors.
export const binaryLabelColor = "#C4B5FD";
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
      if (kind!=="agent" && kind!=="human" && kind!=="metric" && kind!=="webhook") return;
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
export function adaptAgentComposerPill(platform: string, view: unknown, colors: SidebarColors,
  environment?: { document: Doc; Observer: ObserverConstructor }): AgentPillBridge {
  const noop: AgentPillBridge = { update() {}, dispose() {} };
  if (platform !== "web") return noop;
  const doc = environment?.document ?? (typeof document === "undefined" ? null : document);
  const ObserverType = environment?.Observer ?? (typeof MutationObserver === "undefined" ? null : MutationObserver);
  const marker = view as Element | null;
  const markerId = marker?.getAttribute?.("data-testid") ?? "";
  if (!doc || !ObserverType || !markerId) return noop;
  let trigger = marker?.parentElement;
  while (trigger && trigger.getAttribute("role") !== "button") trigger = trigger.parentElement;
  if (!trigger) return noop;
  const button = trigger;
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
    if (!value) { restore(); return; }
    if (entry && entry.label.parentElement !== button) restore();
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
    let natives: Element[] = [];
    for (let depth = 0; branch?.parentElement && depth < 7; depth++, branch = branch.parentElement) {
      natives = Array.from(branch.parentElement.children).filter((node) => node.getAttribute("data-testid") === "composer-diff-stat-pill");
      if (natives.length) break;
    }
    for (const [old, display] of hidden) {
      if (!natives.includes(old)) { restoreStyle(old, display); hidden.delete(old); }
    }
    for (const native of natives) {
      if (!hidden.has(native)) hidden.set(native, native.style.getPropertyValue("display"));
      native.style.setProperty("display", "none");
    }
  }
  const observer = new ObserverType(() => { if (!timer && !disposed) timer = setTimeout(() => { timer = null; render(); }, 120); });
  observer.observe(button, { childList: true, subtree: true });
  // Host labels are inside the button. The native diff pill can be added as a
  // direct sibling of its wrapper. Neither case requires observing a timeline.
  let parent = button.parentElement;
  for (let depth = 0; parent && parent !== doc.body && depth < 7; depth++, parent = parent.parentElement) {
    observer.observe(parent, { childList: true, subtree: false });
  }
  return {
    update(label, tokens) { value = label ? { label, tokens } : null; render(); },
    dispose() { disposed = true; observer.disconnect(); if (timer) clearTimeout(timer); restore(); },
  };
}
