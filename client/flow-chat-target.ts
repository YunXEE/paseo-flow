import { broadcastTarget, chatMembers, type Run } from "../shared/flow";
import { tr } from "./i18n";

type Recipient = { id:string; name:string };
const prefix = /^[@＠]/u;
const separator = /^[\s，,:：]/u;

export function chatRecipients(run:Run):Recipient[] {
  return chatMembers(run).map(({id,name})=>({id,name}));
}

/** A mention is one line: each run of whitespace in a name, line breaks included, becomes one space. */
export function mentionName(name:string) {
  return name.replace(/\s+/gu," ").trim();
}

/** What picking a recipient from the @ list writes at the start of the message, and what keeps it picked. */
export function mentionText(id:string, recipients:Recipient[]) {
  if (id === broadcastTarget) return "@"+tr("全员");
  return "@"+(mentionName(recipients.find(n => n.id === id)?.name ?? id) || id);
}

/** Names that only differ in their whitespace are mentioned alike, so the list adds the ID to tell them apart. */
export function recipientLabel(id:string, recipients:Recipient[]) {
  if (id === broadcastTarget) return tr("@全员");
  const node = recipients.find(n => n.id === id);
  if (!node) return "@"+id;
  const name = mentionName(node.name) || id;
  const duplicate = name==="全员" || name===tr("全员") || recipients.some(other => other.id !== id && mentionName(other.name) === name);
  return "@"+name+(duplicate ? " ("+id+")" : "");
}

/** Only a leading mention addresses a message. Mentions and email addresses in its body stay literal. */
export function prepareChatMessage(draft:string, selected:string|undefined, recipients:Recipient[]):{text:string;target?:string} {
  let text = draft.trim();
  let target = selected;
  if (prefix.test(text)) {
    const input = text.slice(1);
    // @全员 works in every language, beside the word in the app language. i18n-ignore: the Chinese mention.
    const everyone = [...new Set(["全员", tr("全员")])].map(name => ({id:broadcastTarget,name}));
    // A node answers to its name as written, the one-line name the @ list writes, and its ID.
    const aliases = recipients.flatMap(n => [...new Set([n.name, mentionName(n.name), n.id])].map(name => ({id:n.id,name})));
    const names = [...everyone,...aliases].filter(node => node.name &&
      input.startsWith(node.name) && (input.length === node.name.length || separator.test(input.slice(node.name.length))));
    const size = Math.max(0,...names.map(node => node.name.length));
    // The longest mention wins. Nodes whose names fold alike all match it, and only the picked ID tells them apart.
    const matches = [...new Set(names.filter(node => node.name.length === size).map(node => node.id))];
    if (!matches.length) throw Error(tr("未找到这个收件人，请从 @ 名单中选择。"));
    const match = target ? matches.find(id => id === target) : matches.length === 1 ? matches[0] : undefined;
    if (!match) throw Error(target ? tr("正文中的 @ 与选中的收件人不同，请核对。") : tr("有同名节点，请从 @ 名单中选择具体收件人。"));
    target = match;
    text = input.slice(size).replace(/^[\s，,:：]+/u,"").trim();
  }
  if (target && target !== broadcastTarget && !recipients.some(node => node.id === target)) throw Error(tr("所选会话已不可用。"));
  if (!text) throw Error(tr("请填写消息内容。"));
  return {text,...(target ? {target} : {})};
}
