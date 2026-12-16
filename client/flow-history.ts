import { attentionLabels, type Execution, type Message } from "../shared/flow";
import { tr, trText } from "./i18n";

// Keep the daemon prefix out of the body. In particular, never infer delivery status from session housekeeping.
export function deliveryContent(text:string) {
  const prefix=/^(已交付|提交待验) · /.exec(text);
  const pending=prefix?.[1]==="提交待验";
  return {pending, label:!prefix?"":pending?tr(attentionLabels.delivery):tr("已交付"), body:text.slice(prefix?.[0].length??0)};
}

// Only the transcript preview is plain text. Details always use the original Markdown, links and hashes.
export function deliveryExcerpt(body:string) {
  const first=body.trim().replace(/^#{1,6}[ \t]+([^\n]+)\n\s*/,"$1 ").split(/\r?\n[ \t]*\r?\n/,1)[0];
  return first.replace(/^[ \t]*(?:#{1,6}|[-*+>])[ \t]+/gm,"")
    .replace(/!?\[([^\]\n]+)\]\([^)\n]*\)/g,"$1")
    .replace(/\x60+|\*\*/g,"")
    .replace(/\b([a-f0-9]{10})[a-f0-9]{54}\b/gi,"$1…")
    .replace(/\s+/g," ").trim();
}

export function deliveryMarkdown(text: string) {
  const {label,body}=deliveryContent(text);
  return label?label+"\n\n"+body:body;
}

/** Flow writes its own records in Chinese, and they follow the app language. What people and agents wrote stays as written. */
export function shownText(m: Pick<Message, "actor" | "text">) {
  if (m.actor === "system") {
    if (m.text.startsWith("提交待验 · ")) return m.text.replace(/^提交待验/, tr(attentionLabels.delivery));
    if (/^等待(用户|维护者) · /.test(m.text)) return m.text.replace(/^等待(用户|维护者)/, tr(attentionLabels.reply));
    return trText(m.text);
  }
  if (m.actor === "agent" && /^等(用户|维护者)答复 · /.test(m.text)) {
    return m.text.replace(/^等(用户|维护者)答复/, tr(attentionLabels.reply));
  }
  const record = m.actor === "user" && (m.text === "手动结束本次运行" || m.text.startsWith("确认放行 · "));
  return record ? trText(m.text) : m.text;
}
/** Older runs signed the user's records 你 or 维护者. */
export function shownAuthor(by: string) {
  return by === "用户" || by === "你" || by === "维护者" ? tr("用户") : by;
}

export function formatChatTime(at: string, today: Date): string {
  const time = new Date(at);
  if (!Number.isFinite(time.getTime())) return "—";
  const pad = (value: number) => String(value).padStart(2, "0");
  const clock = pad(time.getHours()) + ":" + pad(time.getMinutes());
  const date = pad(time.getMonth() + 1) + "-" + pad(time.getDate());
  if (time.getFullYear() !== today.getFullYear()) return time.getFullYear() + "-" + date + " " + clock;
  if (time.getMonth() !== today.getMonth() || time.getDate() !== today.getDate()) return date + " " + clock;
  return clock;
}

export function chatAuthorColors(messages: readonly Message[], dark: boolean) {
  const agents = new Map<string, string>();
  for (const message of messages) {
    if (message.actor !== "agent") continue;
    const key = message.node ?? message.by;
    if (agents.has(key)) continue;
    // Assign in first-speaking order across the full history. Reserve blue for the user.
    const position = (150 + agents.size * 122.23) % 320;
    const hue = Math.round(position < 195 ? position : position + 40);
    agents.set(key, `hsl(${hue}, 65%, ${dark ? 74 : 29}%)`);
  }
  return (message: Message) => {
    if (message.actor === "user") return dark ? "#8dbef6" : "#245ea1";
    if (message.actor === "agent") return agents.get(message.node ?? message.by);
    return undefined;
  };
}

export function nodeHistory(state:Execution, messages:Message[], nodeId:string) {
  const visits=new Map<number,{visit:number;receipts:Execution["receipts"];artifacts:Execution["artifacts"];commits:Execution["commits"];events:Message[]}>();
  const timeline:Message[]=[];
  function visit(number:number) {
    let record=visits.get(number);
    if(!record){record={visit:number,receipts:[],artifacts:[],commits:[],events:[]};visits.set(number,record);}
    return record;
  }
  if(state.visit>0)visit(state.visit);
  for(const item of state.receipts)visit(item.visit).receipts.push(item);
  for(const item of state.artifacts)visit(item.visit).artifacts.push(item);
  for(const item of state.commits)visit(item.visit).commits.push(item);
  // Older stores append the numbered manifest and completion together in one transaction.
  let manifestVisit:number|undefined;
  for(const m of messages){
    if(m.node!==nodeId)continue;
    const manifest=m.actor==="system"&&m.text.match(/^已交付清单 · 第 (\d+) 次 · Workspace /);
    const number=m.visit??(manifest?Number(manifest[1]):m.actor==="system"&&m.text.startsWith("已交付 · ") /* i18n-ignore: daemon text */?manifestVisit:undefined);
    manifestVisit=manifest?Number(manifest[1]):undefined;
    if(!number){timeline.push(m);continue;}
    const record=visit(number);
    if(!manifest||!record.receipts.length)record.events.push(m);
  }
  return {visits:[...visits.values()].sort((a,b)=>b.visit-a.visit),timeline};
}
