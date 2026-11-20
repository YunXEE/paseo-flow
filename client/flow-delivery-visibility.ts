/// <reference lib="dom" />
import { useLayoutEffect, useRef, useState } from "react";
import type { ScrollView, View } from "react-native";

// A retained Paseo tab stays mounted with no visible area. Its Flow can use cached
// data while hidden and resume live updates when the same tab is shown again.
export function observeRunVisibility(element: HTMLElement, onChange: (visible: boolean) => void) {
  const doc = element.ownerDocument, win = doc.defaultView;
  if (!win?.IntersectionObserver) {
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
  observer.observe(element);
  doc.addEventListener("visibilitychange", update);
  return () => {
    observer.disconnect();
    doc.removeEventListener("visibilitychange", update);
  };
}

export function useFlowVisibility<T extends ScrollView | View = View>() {
  const ref = useRef<T>(null);
  const canObserve = typeof document !== "undefined" && !!document.defaultView?.IntersectionObserver;
  const [visible, setVisible] = useState(!canObserve);
  useLayoutEffect(() => {
    if (canObserve && ref.current) return observeRunVisibility(ref.current as unknown as HTMLElement, setVisible);
  }, [canObserve]);
  return { ref, visible };
}

export function deliveryIsVisible(element:HTMLElement,intersection:Pick<DOMRectReadOnly,"left"|"right"|"top"|"bottom">) {
  const doc=element.ownerDocument;
  if(!element.isConnected||doc.visibilityState!=="visible"||!doc.hasFocus()||element.closest('[hidden],[inert],[aria-hidden="true"]'))return false;
  const rect=element.getBoundingClientRect();
  const left=Math.max(rect.left,intersection.left),right=Math.min(rect.right,intersection.right);
  const top=Math.max(rect.top,intersection.top),bottom=Math.min(rect.bottom,intersection.bottom);
  if(right<=left||bottom<=top)return false;
  // Mounted explorer tabs and dialogs may overlap at exactly the same coordinates.
  const hit=doc.elementFromPoint((left+right)/2,(top+bottom)/2);
  return !!hit&&element.contains(hit);
}

export function observeVisibleDelivery(element:HTMLElement,seen:()=>void) {
  const doc=element.ownerDocument,win=doc.defaultView;
  if(!win?.IntersectionObserver)return;
  let intersection:DOMRectReadOnly|undefined,frame=0,live=true;
  function check(){
    if(!live||!win||frame)return;
    frame=win.requestAnimationFrame(()=>{
      frame=0;
      if(live&&intersection&&deliveryIsVisible(element,intersection))seen();
    });
  }
  const observer=new win.IntersectionObserver(([entry])=>{
    intersection=entry?.isIntersecting?entry.intersectionRect:undefined;
    check();
  });
  observer.observe(element);
  win.addEventListener("focus",check);
  doc.addEventListener("visibilitychange",check);
  doc.addEventListener("focusin",check);
  // A previously hidden tab can also be selected without focus moving to its content.
  const tabs=new win.MutationObserver(check);
  tabs.observe(doc.body,{subtree:true,attributes:true,attributeFilter:["aria-selected","aria-hidden","hidden"]});
  return ()=>{
    live=false;
    observer.disconnect();tabs.disconnect();win.cancelAnimationFrame(frame);
    win.removeEventListener("focus",check);
    doc.removeEventListener("visibilitychange",check);
    doc.removeEventListener("focusin",check);
  };
}
