import { broadcastTarget, chatMembers, type Run } from "../shared/flow";
import { tr } from "./i18n";

type Recipient = { id:string; name:string };
const prefix = /^[@＠]/u;
const separator = /^[\s，,:：]/u;

export function chatRecipients(run:Run):Recipient[] {
  return chatMembers(run).map(({id,name})=>({id,name}));
}

export function recipientLabel(id:string, recipients:Recipient[]) {
  if (id === broadcastTarget) return tr("@全员");
  const node = recipients.find(n => n.id === id);
  if (!node) return "@"+id;
  const duplicate = node.name==="全员" || node.name===tr("全员") || recipients.some(other => other.id !== id && other.name === node.name);
  return "@"+node.name+(duplicate ? " ("+id+")" : "");
}

/** Only a leading mention addresses a message. Mentions and email addresses in its body stay literal. */
export function prepareChatMessage(draft:string, selected:string|undefined, recipients:Recipient[]):{text:string;target?:string} {
  let text = draft.trim();
  let target = selected;
  if (prefix.test(text)) {
    const input = text.slice(1);
    // @全员 works in every language, beside the word in the app language. i18n-ignore: the Chinese mention.
    const everyone = [...new Set(["全员", tr("全员")])].map(name => ({id:broadcastTarget,name}));
    const names = [...everyone,...recipients.flatMap(n=>n.id===n.name?[n]:[n,{id:n.id,name:n.id}])].filter(node =>
      input.startsWith(node.name) && (input.length === node.name.length || separator.test(input.slice(node.name.length))));
    const size = Math.max(0,...names.map(node => node.name.length));
    const matches = names.filter(node => node.name.length === size);
    if (!matches.length) throw Error(tr("未找到这个收件人，请从 @ 名单中选择。"));
    const match = target ? matches.find(node => node.id === target) : matches.length === 1 ? matches[0] : undefined;
    if (!match) throw Error(target ? tr("正文中的 @ 与选中的收件人不同，请核对。") : tr("有同名节点，请从 @ 名单中选择具体收件人。"));
    target = match.id;
    text = input.slice(size).replace(/^[\s，,:：]+/u,"").trim();
  }
  if (target && target !== broadcastTarget && !recipients.some(node => node.id === target)) throw Error(tr("所选会话已不可用。"));
  if (!text) throw Error(tr("请填写消息内容。"));
  return {text,...(target ? {target} : {})};
}
