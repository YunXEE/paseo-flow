import { defineTranslations, useTranslation, type PluginClientContext, type PluginText } from "@getpaseo/plugin/client";
import { errorText } from "../shared/error-text";
import { en } from "./i18n-en";

/**
 * Flow's interface follows the Paseo app language: Simplified Chinese for a `zh` locale, English otherwise. The Chinese
 * text in the code is the key; `en` maps it to English. Apps without plugin translations, and tests, keep Chinese.
 */
type Vars = Readonly<Record<string, string | number | boolean | null | undefined>>;
type I18n = PluginClientContext["i18n"] | undefined;
const key = Symbol.for("paseo-flow.i18n.v1");
const renderer = globalThis as typeof globalThis & { [key]?: { i18n: I18n } };
const state = renderer[key] ??= { i18n: undefined };

/** Remembers the app's language source. Every installation passes the same app language. */
export function attachI18n(client: { i18n?: I18n }) {
  if (client.i18n) state.i18n = client.i18n;
}
export function locale() {
  return state.i18n?.locale ?? "zh-CN";
}
export function chinese() {
  return /^zh(-|$)/i.test(locale());
}

/** `{name}` takes a value. In English, `{n:item:items}` picks the singular when n is 1. */
function fill(text: string, vars?: Vars) {
  if (!vars) return text;
  return text.replace(/\{(\w+)(?::([^:{}]*):([^{}]*))?\}/g, (whole, name: string, one?: string, other?: string) => {
    if (!(name in vars)) return whole;
    const value = vars[name];
    if (one !== undefined) return Number(value) === 1 ? one : other ?? one;
    return value === null || value === undefined ? "" : String(value);
  });
}

/** Flow's interface text in the app language. A key may end in `@@context` to tell two meanings of the same Chinese apart. */
export function tr(zh: string, vars?: Vars) {
  const shown = zh.split("@@")[0];
  return fill(chinese() ? shown : en[zh] ?? shown, vars);
}

// Messages from the daemon and from shared validation arrive as Chinese text. Known ones are translated by template.
// A value inside 「」 is a name and stays as it is; other values, such as a cause after " · ", are translated in turn.
type Pattern = { regex: RegExp; names: { name: string; raw: boolean }[]; zh: string };
let patterns: Pattern[] | undefined;
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function compile() {
  const list: Pattern[] = [];
  for (const zh of Object.keys(en)) {
    if (!/\{\w+(?::[^{}]*)?\}/.test(zh)) continue;
    const names: Pattern["names"] = [];
    const parts = zh.split(/(\{\w+(?::[^{}]*)?\})/);
    const source = parts.map((part, index) => {
      const slot = /^\{(\w+)(?::[^{}]*)?\}$/.exec(part);
      if (!slot) return escape(part);
      names.push({ name: slot[1], raw: /「$/.test(parts[index - 1] ?? "") });
      return "([\\s\\S]+?)";
    }).join("");
    list.push({ regex: new RegExp("^" + source + "$"), names, zh });
  }
  // Longer templates are more specific.
  return list.sort((a, b) => b.zh.length - a.zh.length);
}
function byTemplate(text: string, list: Pattern[]) {
  for (const pattern of list) {
    const match = pattern.regex.exec(text);
    if (!match) continue;
    const vars: Record<string, string> = {};
    pattern.names.forEach(({ name, raw }, index) => { vars[name] = raw ? match[index + 1] : trText(match[index + 1]); });
    return fill(en[pattern.zh], vars);
  }
}
/** A message composed elsewhere, translated when it matches a known template. Unknown text is shown as it is. */
export function trText(text: string | null | undefined): string {
  if (!text) return text ?? "";
  if (chinese()) return text;
  const direct = en[text];
  if (direct !== undefined) return direct;
  patterns ??= compile();
  // Several lines are translated one by one unless a template spans them.
  if (text.includes("\n")) return byTemplate(text, patterns.filter(pattern => pattern.zh.includes("\n")))
    ?? text.split("\n").map(line => trText(line)).join("\n");
  // A list joined with ， is translated when every item is known, before a template could take the list as one value.
  const items = text.split("，");
  if (items.length > 1) {
    const shown = items.map(item => trText(item));
    if (shown.every((item, index) => item !== items[index])) return shown.join(", ");
  }
  const templated = byTemplate(text, patterns);
  if (templated !== undefined) return templated;
  // A message that ends with a cause: translate the known part and keep the cause.
  const split = /^(.+?[。：:·])\s*([\s\S]+)$/.exec(text);
  if (split && en[split[1]] !== undefined) return en[split[1]] + " " + trText(split[2]);
  return text;
}
/** What went wrong, for the user. */
export const trError = (error: unknown) => trText(errorText(error));

const labels = typeof defineTranslations === "function" ? defineTranslations({ resources: {
  en: { developer:"Developer", library: "Flow library", projectSettings: "Project settings", flowData: "Flow data",
    task: "Flow task", runGraph: "Run graph", relay:"Relay", openLibrary: "Open Flow library", changes: "Flow changes" },
  "zh-CN": { developer:"开发者", library: "Flow 库", projectSettings: "项目设置", flowData: "Flow 数据",
    task: "Flow 任务", runGraph: "运行图", relay:"接力", openLibrary: "打开 Flow 库", changes: "Flow 更改" },
} }) : undefined;
type Label = "developer" | "library" | "projectSettings" | "flowData" | "task" | "runGraph" | "relay" | "openLibrary" | "changes";
const chineseLabels: Record<Label, string> = { developer:"开发者", library: "Flow 库", projectSettings: "项目设置", flowData: "Flow 数据",
  task: "Flow 任务", runGraph: "运行图", relay:"接力", openLibrary: "打开 Flow 库", changes: "Flow 更改" };
/** A label Paseo shows, such as a screen title, resolved by Paseo in the app language. */
export function label(name: Label): PluginText {
  return labels && state.i18n ? labels.message(name) : chineseLabels[name];
}

/** Re-renders the calling component when the app language changes. */
export function useLocale() {
  // The app's translation runtime is either present for the plugin's whole lifetime or absent.
  if (labels && state.i18n && typeof useTranslation === "function") return useTranslation(labels).locale;
  return locale();
}

/** A part of a date or time in two digits. */
export const pad = (n: number) => String(n).padStart(2, "0");
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "12月3日 23:32" or "Dec 3 23:32", with the year once it is not this year's. */
export function shortDate(at: Date, time = false, now = new Date()) {
  const year = at.getFullYear() !== now.getFullYear();
  const clock = time ? " " + pad(at.getHours()) + ":" + pad(at.getMinutes()) : "";
  if (chinese()) return (year ? at.getFullYear() + "年" : "") + (at.getMonth() + 1) + "月" + at.getDate() + "日" + clock;
  return months[at.getMonth()] + " " + at.getDate() + (year ? ", " + at.getFullYear() : "") + clock;
}
