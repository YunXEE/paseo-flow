// Desktop/browser presentation adapter. Native clients never touch browser globals.
import type { Point } from "./flow-geometry";
import type { FlowNode } from "../shared/flow";

type Style = { getPropertyValue(name: string): string; setProperty(name: string, value: string): void; removeProperty(name: string): void };
type Element = { textContent: string | null; appendChild(child: Element): unknown; remove(): void };
type Doc = { head: Element; createElement(tag: string): Element };
declare const document: Doc;
/** Paseo sizes controls for touch when the primary pointer is coarse. Native apps are always touch. */
export function coarsePointer(platform:string):boolean {
  if(platform!=="web")return true;
  const media=(globalThis as {matchMedia?:(query:string)=>{matches:boolean}}).matchMedia;
  return !!media?.("(pointer: coarse)").matches;
}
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
  down(id:number,p:Point,pan:boolean,box?:boolean):void; move(id:number,p:Point):void; up(id:number,p:Point):void;
  cancel():void; wheel(p:Point,delta:number):void; key(key:string,command:boolean,shift:boolean):boolean;
  drop(kind:FlowNode["kind"],p:Point):void;
}
const shapeFormat = "application/x-paseo-flow-shape";
// Focus taken with the pointer shows no ring. Blur clears this, so focus reached with Tab keeps the browser's ring.
function pointerFocus(el:CanvasElement) {
  el.style.setProperty("outline","none");
  el.focus({preventScroll:true});
}
// Scope pointer capture to this panel so a drag can continue over the canvas.
export function inspectorResizeInput(platform:string,view:unknown,read:()=>number,move:(width:number)=>void,finish:()=>void) {
  if(platform!=="web"||!view)return ()=>{};
  const el=view as CanvasElement;
  let drag:{id:number;x:number;width:number}|null=null;
  const handlers:Record<string,(e:CanvasInputEvent)=>void>={
    pointerdown(e){
      if(e.button!==0 || drag)return;
      e.preventDefault();pointerFocus(el);
      drag={id:e.pointerId,x:e.clientX,width:read()};el.setPointerCapture(e.pointerId);
    },
    pointermove(e){if(drag?.id===e.pointerId)move(drag.width+drag.x-e.clientX);},
    lostpointercapture(){if(drag){drag=null;finish();}},
    blur(){el.style.removeProperty("outline");},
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
      consume(e);pointerFocus(el);active.add(e.pointerId);el.setPointerCapture(e.pointerId);
      current().down(e.pointerId,local(e),space || e.button===1,e.shiftKey);
    },
    pointermove(e) {current().move(e.pointerId,local(e));},
    pointerup(e) {if (active.delete(e.pointerId)) current().up(e.pointerId,local(e));},
    lostpointercapture(e) {if (active.has(e.pointerId)) handlers.pointercancel(e);},
    pointercancel() {active.clear();current().cancel();},
    blur() {space=false;active.clear();current().cancel();el.style.removeProperty("outline");},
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
      if (kind!=="agent" && kind!=="human" && kind!=="webhook") return;
      consume(e);pointerFocus(el);current().drop(kind,local(e));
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
export const readyAgentDiffMarker = "categorized-agent-pill-ready-";

// Paseo renders one composer track per pane. Keep Workspace diff as the fallback
// until that track has task/agent data, even when its native button remounts.
export function installAgentComposerDiffStyle(platform: string, doc = typeof document === "undefined" ? null : document) {
  if (platform !== "web" || !doc?.head || globalThis.CSS?.supports?.("selector(:has(*))")===false) return () => {};
  const style = doc.createElement("style");
  style.textContent = `[data-testid="composer-track-scroll"]:has([data-testid^="${readyAgentDiffMarker}"]) [data-testid="composer-diff-stat-pill"] { display: none !important; }`;
  doc.head.appendChild(style);
  return () => style.remove();
}
