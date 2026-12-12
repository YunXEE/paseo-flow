// Desktop/browser presentation adapter. Native clients never touch browser globals.
import type { Point } from "./flow-geometry";
import type { FlowNode } from "../shared/flow";

type Style = { getPropertyValue(name: string): string; setProperty(name: string, value: string): void; removeProperty(name: string): void };
type Element = { textContent: string | null; appendChild(child: Element): unknown; remove(): void };
type Doc = { head: Element; createElement(tag: string): Element };
declare const document: Doc;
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
/** Whether the user has text selected on the page, so a press that ends a drag-select does not also toggle a card. */
export function hasTextSelection(platform:string):boolean {
  if(platform!=="web"||typeof window==="undefined")return false;
  return !!window.getSelection()?.toString();
}

// Paseo's menu keys, for a popover layer on the desktop. Items take focus from the arrows only, as in Paseo's popovers.
type MenuElement = { tagName:string; getAttribute(name:string):string|null; closest(selector:string):MenuElement|null;
  querySelectorAll(selector:string):ArrayLike<MenuElement>; contains(node:unknown):boolean; focus():void; click():void;
  ownerDocument:{ activeElement:unknown; addEventListener(name:string,fn:(e:CanvasInputEvent)=>void,capture:boolean):void;
    removeEventListener(name:string,fn:(e:CanvasInputEvent)=>void,capture:boolean):void } };
const menuItems = '[role="menuitem"],[role="checkbox"]';
/**
 * Arrows, Home and End move between the items of the surface that holds focus, Enter and Space choose one, ArrowRight opens
 * a submenu and moves into it. ArrowLeft asks `back` to close the innermost submenu, and Escape asks `escape`.
 */
export function popoverKeys(platform:string,view:unknown,on:{escape():void;back?():boolean}) {
  if(platform!=="web"||!view)return ()=>{};
  const root=view as MenuElement, doc=root.ownerDocument;
  const enabled=(surface:MenuElement)=>Array.from(surface.querySelectorAll(menuItems)).filter(item=>item.getAttribute("aria-disabled")!=="true");
  const consume=(e:CanvasInputEvent)=>{e.preventDefault();e.stopPropagation();};
  // Stepping out of a submenu puts focus back on the row that opened it.
  function owner(surfaces:MenuElement[],surface:MenuElement|null) {
    const at=surface?surfaces.indexOf(surface):-1;
    return at>0?surfaces[at-1].querySelectorAll('[aria-expanded="true"]')[0]??null:null;
  }
  function key(e:CanvasInputEvent) {
    const active=doc.activeElement as MenuElement|null;
    const inside=!!active&&root.contains(active);
    const surfaces=Array.from(root.querySelectorAll('[role="menu"]'));
    const surface=inside?active!.closest('[role="menu"]'):null;
    if(e.key==="Escape"){consume(e);const back=owner(surfaces,surface);on.escape();back?.focus();return;}
    if(!inside||/^(INPUT|TEXTAREA)$/.test(active!.tagName)||!surface)return;
    const items=enabled(surface), at=items.indexOf(active!);
    let next:number|null=null;
    if(e.key==="ArrowDown")next=at<0?0:(at+1)%items.length;
    else if(e.key==="ArrowUp")next=at<0?items.length-1:(at-1+items.length)%items.length;
    else if(e.key==="Home")next=0;
    else if(e.key==="End")next=items.length-1;
    if(next!==null){consume(e);items[next]?.focus();return;}
    if((e.key==="Enter"||e.key===" ")&&at>=0){consume(e);active!.click();return;}
    if(e.key==="ArrowRight"&&at>=0&&active!.getAttribute("aria-haspopup")){
      consume(e);active!.click();
      // React renders the submenu after this event, so look for it once the event is done.
      setTimeout(()=>{
        const opened=Array.from(root.querySelectorAll('[role="menu"]')).pop();
        if(opened&&opened!==surface)enabled(opened)[0]?.focus();
      },0);
      return;
    }
    if(e.key==="ArrowLeft"){const back=owner(surfaces,surface);if(on.back?.()){consume(e);back?.focus();}}
  }
  doc.addEventListener("keydown",key,true);
  return ()=>doc.removeEventListener("keydown",key,true);
}
