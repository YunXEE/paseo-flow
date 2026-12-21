// Local attachments and shared deliveries use the same preview formats and limit.
const media:Record<string,string>={".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg",".gif":"image/gif",".webp":"image/webp",
  ".html":"text/html",".htm":"text/html",".md":"text/markdown",".markdown":"text/markdown",".txt":"text/plain",".mp4":"video/mp4",".webm":"video/webm"};
export const previewLimit=32*1024*1024;

export function previewMime(path:string):string|undefined {
  const name=path.slice(Math.max(path.lastIndexOf("/"),path.lastIndexOf("\\"))+1);
  const dot=name.lastIndexOf(".");
  return dot>0 ? media[name.slice(dot).toLowerCase()] : undefined;
}

export function canPreview(name:string,bytes:number) {
  return bytes>=0 && bytes<=previewLimit && !!previewMime(name);
}
