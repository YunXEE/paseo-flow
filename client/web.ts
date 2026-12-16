// Desktop/browser presentation adapter, and the only module that touches browser APIs. Each export takes the platform
// and does nothing, or returns its native answer, unless that is "web". The types below describe only what Flow reads.
import { createElement, type CSSProperties, type ReactElement } from "react";
import type { Point } from "./flow-geometry";
import type { FlowNode } from "../shared/flow";

type Style = { getPropertyValue(name: string): string; setProperty(name: string, value: string): void; removeProperty(name: string): void };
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
/** Nested Markdown links and copy controls own their click, even inside a pressable card. */
export function isNestedControl(target:unknown, container:unknown) {
  const element=target as {closest?:(selector:string)=>unknown}|null;
  const control=element?.closest?.('a,button,input,[role="link"],[role="button"]');
  return !!control && control!==container;
}

/** Whether the user has text selected on the page, so a press that ends a drag-select does not also toggle a card. */
export function hasTextSelection(platform:string):boolean {
  if(platform!=="web")return false;
  return !!(globalThis as {getSelection?():{toString():string}|null}).getSelection?.()?.toString();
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

type KeyStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void };
/**
 * Keys this client remembers, such as the workspaces whose Explorer Flow already tidied. A browser keeps them across
 * launches; native keeps them while the app runs.
 */
export function rememberedKeys(platform: string, name: string, limit = 500) {
  const memory = new Set<string>();
  const storage = platform === "web" ? (globalThis as { localStorage?: KeyStorage }).localStorage : undefined;
  function stored(): string[] {
    try { const value: unknown = JSON.parse(storage?.getItem(name) ?? "[]"); return Array.isArray(value) ? value.filter(v => typeof v === "string") : []; }
    catch { return []; }
  }
  return {
    has(key: string) { return memory.has(key) || stored().includes(key); },
    add(key: string) {
      memory.add(key);
      if (!storage) return;
      try { storage.setItem(name, JSON.stringify([...stored().filter(k => k !== key), key].slice(-limit))); } catch { /* Storage is full or blocked. */ }
    },
  };
}

type TabStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void };
const tabStorage = (platform: string) => platform === "web" ? (globalThis as { sessionStorage?: TabStorage }).sessionStorage : undefined;
/** A value this browser tab keeps across reloads of the plugin. Native and blocked storage keep nothing. */
export function readTabValue(platform: string, key: string): string | null {
  try { return tabStorage(platform)?.getItem(key) ?? null; } catch { return null; }
}
export function writeTabValue(platform: string, key: string, value: string | null) {
  try {
    const storage = tabStorage(platform);
    if (value === null) storage?.removeItem(key); else storage?.setItem(key, value);
  } catch { /* Storage is full or blocked. */ }
}

type Frames = { requestAnimationFrame?(fn: () => void): number; cancelAnimationFrame?(id: number): void; document?: { hidden?: boolean } };
/** Waits for the browser's next paint, so a press shows before a heavier pane mounts. Native and a hidden window don't wait. */
export function afterNextPaint(platform: string): Promise<void> | undefined {
  const page = globalThis as Frames;
  const frame = page.requestAnimationFrame?.bind(page);
  if (platform !== "web" || !frame || !page.document || page.document.hidden) return;
  return new Promise<void>(resolve => {
    const id = frame(() => { clearTimeout(deadline); setTimeout(resolve, 0); });
    // A window can be hidden after requesting a frame.
    const deadline = setTimeout(() => { page.cancelAnimationFrame?.(id); resolve(); }, 50);
  });
}

type MediaList = { matches: boolean; addEventListener(name: "change", fn: () => void): void; removeEventListener(name: "change", fn: () => void): void };
/** Reports a CSS media query now and whenever it changes, and returns the cleanup. Returns undefined, reporting nothing, off the web. */
export function watchMedia(platform: string, query: string, onChange: (matches: boolean) => void) {
  const media = platform === "web" ? (globalThis as { matchMedia?(query: string): MediaList }).matchMedia?.(query) : undefined;
  if (!media) return;
  const sync = () => onChange(media.matches);
  sync(); media.addEventListener("change", sync);
  return () => media.removeEventListener("change", sync);
}

type Spin = { cancel(): void; startTime: number | null };
type Animatable = { animate?(frames: object[], options: object): Spin };
/** Turns a web view once every `period` ms. Every ring starts from the page's clock, so they turn together. Reduced motion holds it still. */
export function spinView(platform: string, view: unknown, period: number) {
  const el = view as Animatable | null;
  const animate = typeof el?.animate === "function" ? el.animate.bind(el) : undefined;
  if (platform !== "web" || !animate) return;
  let spin: Spin | undefined;
  const sync = (reduced: boolean) => {
    spin?.cancel(); spin = undefined;
    if (reduced) return;
    spin = animate([{ transform: "rotate(0deg)" }, { transform: "rotate(360deg)" }], { duration: period, easing: "linear", iterations: Infinity });
    spin.startTime = 0;
  };
  const stop = watchMedia(platform, "(prefers-reduced-motion: reduce)", sync);
  if (!stop) sync(false);
  return () => { stop?.(); spin?.cancel(); };
}

/** Whether a focused view shows its focus ring: always on native, and on the web only for keyboard focus. */
export function showsFocusRing(platform: string, target: unknown): boolean {
  return platform !== "web" || !!(target as { matches?(selector: string): boolean } | null)?.matches?.(":focus-visible");
}

/** Whether a mounted web view has a box on the page. A retained hidden tab has none. Native answers false. */
export function rendersOnPage(platform: string, view: unknown): boolean {
  return platform === "web" && !!(view as { getClientRects?(): ArrayLike<unknown> } | null)?.getClientRects?.().length;
}

/** Scrolls the nearest scroll view just enough to show this web view. */
export function scrollIntoView(platform: string, view: unknown) {
  if (platform === "web") (view as { scrollIntoView?(options: { block: string }): void } | null)?.scrollIntoView?.({ block: "nearest" });
}

type Box = { left: number; right: number; top: number; bottom: number; width: number; height: number };
type Intersection = { isIntersecting: boolean; intersectionRect: Box };
type Events = { addEventListener(name: string, fn: () => void): void; removeEventListener(name: string, fn: () => void): void };
type PageWindow = Events & {
  IntersectionObserver?: new (fn: (entries: Intersection[]) => void, options?: { threshold: number[] }) => { observe(target: unknown): void; disconnect(): void };
  MutationObserver: new (fn: () => void) => { observe(target: unknown, options: object): void; disconnect(): void };
  requestAnimationFrame(fn: () => void): number; cancelAnimationFrame(id: number): void;
};
type PageDocument = Events & { hidden: boolean; visibilityState: string; body: unknown; defaultView: PageWindow | null;
  hasFocus(): boolean; elementFromPoint(x: number, y: number): unknown };
type PageElement = { ownerDocument: PageDocument; isConnected: boolean; closest(selector: string): unknown;
  getBoundingClientRect(): Box; contains(node: unknown): boolean };

/** Whether this client can tell if a mounted view is on screen. Native treats every mounted view as shown. */
export function canWatchVisibility(platform: string) {
  return platform === "web" && typeof (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver === "function";
}

// A retained Paseo tab stays mounted with no visible area. Its Flow can use cached
// data while hidden and resume live updates when the same tab is shown again.
export function observeRunVisibility(platform: string, view: unknown, onChange: (visible: boolean) => void) {
  const doc = platform === "web" ? (view as PageElement | null)?.ownerDocument : undefined, win = doc?.defaultView;
  if (!doc || !win?.IntersectionObserver) {
    onChange(true);
    return;
  }
  let intersects = false;
  const update = () => onChange(intersects && !doc.hidden);
  const observer = new win.IntersectionObserver(entries => {
    const entry = entries[entries.length - 1];
    if (!entry) return;
    intersects = entry.isIntersecting && entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0;
    update();
  }, { threshold: [0, Number.EPSILON] });
  observer.observe(view);
  doc.addEventListener("visibilitychange", update);
  return () => {
    observer.disconnect();
    doc.removeEventListener("visibilitychange", update);
  };
}

export function deliveryIsVisible(platform: string, view: unknown, intersection: Pick<Box, "left" | "right" | "top" | "bottom">) {
  const element = view as PageElement | null;
  if (platform !== "web" || !element) return false;
  const doc = element.ownerDocument;
  if (!element.isConnected || doc.visibilityState !== "visible" || !doc.hasFocus() || element.closest('[hidden],[inert],[aria-hidden="true"]')) return false;
  const rect = element.getBoundingClientRect();
  const left = Math.max(rect.left, intersection.left), right = Math.min(rect.right, intersection.right);
  const top = Math.max(rect.top, intersection.top), bottom = Math.min(rect.bottom, intersection.bottom);
  if (right <= left || bottom <= top) return false;
  // Mounted explorer tabs and dialogs may overlap at exactly the same coordinates.
  const hit = doc.elementFromPoint((left + right) / 2, (top + bottom) / 2);
  return !!hit && element.contains(hit);
}

export function observeVisibleDelivery(platform: string, view: unknown, seen: () => void) {
  const doc = platform === "web" ? (view as PageElement | null)?.ownerDocument : undefined, win = doc?.defaultView;
  if (!doc || !win?.IntersectionObserver) return;
  let intersection: Box | undefined, frame = 0, live = true;
  function check() {
    if (!live || !win || frame) return;
    frame = win.requestAnimationFrame(() => {
      frame = 0;
      if (live && intersection && deliveryIsVisible(platform, view, intersection)) seen();
    });
  }
  const observer = new win.IntersectionObserver(([entry]) => {
    intersection = entry?.isIntersecting ? entry.intersectionRect : undefined;
    check();
  });
  observer.observe(view);
  win.addEventListener("focus", check);
  doc.addEventListener("visibilitychange", check);
  doc.addEventListener("focusin", check);
  // A previously hidden tab can also be selected without focus moving to its content.
  const tabs = new win.MutationObserver(check);
  tabs.observe(doc.body, { subtree: true, attributes: true, attributeFilter: ["aria-selected", "aria-hidden", "hidden"] });
  return () => {
    live = false;
    observer.disconnect(); tabs.disconnect(); win.cancelAnimationFrame(frame);
    win.removeEventListener("focus", check);
    doc.removeEventListener("visibilitychange", check);
    doc.removeEventListener("focusin", check);
  };
}

// Paseo's UI kit has no image of an SVG, slider, color picker or video player. On the web Flow uses the browser's own.
/** Artwork the browser draws from a data URL. Native draws it with Icon instead. */
export function webImage(platform: string, src: string, style: CSSProperties): ReactElement | null {
  return platform === "web" ? createElement("img", { src, alt: "", draggable: false, style }) : null;
}
/** The browser's range slider. Native shows minus and plus buttons instead. */
export function webRange(platform: string, p: { label: string; value: number; min: number; max: number; accent: string; onChange(value: number): void }): ReactElement | null {
  if (platform !== "web") return null;
  return createElement("input", { type: "range", "aria-label": p.label, value: p.value, min: p.min, max: p.max, step: 1,
    style: { width: "100%", margin: 0, accentColor: p.accent },
    onChange: (e: unknown) => p.onChange((e as { currentTarget: { valueAsNumber: number } }).currentTarget.valueAsNumber) });
}
/** The browser's color picker. Native types a hex value instead. */
export function webColorInput(platform: string, p: { label: string; value: string; onChange(value: string): void }): ReactElement | null {
  if (platform !== "web") return null;
  return createElement("input", { type: "color", "aria-label": p.label, value: p.value,
    style: { cursor: "pointer", width: 48, height: 32, border: 0, backgroundColor: "transparent" },
    onChange: (e: unknown) => p.onChange((e as { currentTarget: { value: string } }).currentTarget.value) });
}
/** The browser's video player for a video file. Native lists the file without a player. */
export function webVideo(platform: string, src: string, maxHeight: number): ReactElement | null {
  return platform === "web" ? createElement("video", { controls: true, preload: "metadata", src, style: { width: "100%", maxHeight } }) : null;
}
/** Dims every pressed button in the Flow sidebar on the web, as Paseo's own rows do. Native rows dim through Pressable. */
export function sidebarPressStyle(platform: string): ReactElement | null {
  return platform === "web" ? createElement("style", null,
    '[data-testid="coco-sidebar-frame"] :is([role="button"],button):active { opacity: .65 !important; }') : null;
}
