import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { before } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";

// Supply the UI bindings normally provided by the Paseo host.
export { TextInput } from "react-native-web";
export const Icon = ({ name }) => h("span", { "data-icon": name });
export const Modal = undefined, useToast = () => ({});
let Deliverables;
before(async () => {
  const loader = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "@getpaseo/plugin/client/ui") return { url: import.meta.url, shortCircuit: true };
      return next(specifier === "react-native" ? "react-native-web" : specifier, context);
    },
  });
  ({ Deliverables } = await import("../client/flow-deliverables.tsx").finally(() => loader.deregister()));
});

const c = { surface0: "#fff", surface1: "#fafafa", surface2: "#eee", foreground: "#222",
  foregroundMuted: "#777", border: "#ddd", accent: "#20744a", statusSuccess: "#20744a" };
function form(fields) {
  const items = [{ id: "a", name: "核查结论", des: "说明缺口", manualReview: false, ...fields },
    { id: "b", name: "动画片段索引", des: "来源版本", check: { type: "file" } }];
  const markup = renderToStaticMarkup(h(Deliverables, { c, items, change: () => assert.fail("render changed the graph") }));
  return parseHTML("<main>" + markup + "</main>").document.querySelector("main");
}

test("交付编辑器只展开首项，举证说明默认隐藏且图标有可访问名称", () => {
  const root = form({ criteria: ["核对来源\n和版本", "报告缺口"] });
  assert.equal(root.textContent.split("核查结论").length, 2);
  assert.ok(root.querySelector('[aria-label="Agent 逐条举证"] [data-icon="Info"]'));
  assert.ok(!root.textContent.includes("Agent 逐条举证"));
  assert.equal(root.querySelectorAll("textarea").length, 3);
  assert.equal(root.querySelector('[aria-label="验收标准 1"]').textContent, "核对来源\n和版本");
  assert.ok(root.querySelector('[aria-label="移除标准 2"]'));
  assert.ok(root.querySelector('[aria-label="展开交付项 2"]'));
  assert.ok(!root.textContent.includes("来源版本"));
});

test("达到标准上限时禁止继续添加，只展开当前校验的参数，仍可单独要求人工验收", () => {
  const root = form({ criteria: Array.from({ length: 16 }, (_, i) => "第 " + (i + 1) + " 项"),
    check: { type: "github-actions", repo: "owner/repo", workflow: ".github/workflows/ci.yml", jobs: ["win", "mac"] },
    manualReview: true });
  assert.ok(root.querySelector('[aria-label="最多 16 条标准"][aria-disabled="true"]'));
  assert.ok(root.querySelector('[aria-label="工作流文件路径"]'));
  assert.equal(root.querySelector('[aria-label="必需任务名称（每行一个）"]').textContent, "win\nmac");
  assert.ok(!root.querySelector('[aria-label="可执行程序"]'));
  assert.ok(root.querySelector('input[aria-label="人工验收"][checked]'));
});

test("本地文件使用独立后缀输入与文本开关，校验说明只在请求时显示", () => {
  const root = form({ check: { type: "file", extensions: [".md", ".txt"], text: true } });
  assert.equal(root.querySelector('input[aria-label="允许的后缀（可选）"]').getAttribute("value"), ".md, .txt");
  assert.ok(root.querySelector('input[aria-label="要求文本内容"][checked]'));
  assert.ok(root.querySelector('[aria-label="校验说明"][aria-expanded="false"] [data-icon="Info"]'));
  assert.ok(!root.textContent.includes("检查工作区里的实际文件"));
  assert.ok(root.querySelector('input[aria-label="人工验收"]:not([checked])'));
});

test("校验说明随校验方式出现，网址不显示本地文件的文本开关", () => {
  assert.ok(!form({}).querySelector('[aria-label="校验说明"]'));
  const root = form({ check: { type: "url" } });
  assert.ok(root.querySelector('[aria-label="校验说明"]'));
  assert.ok(!root.querySelector('[aria-label="要求文本内容"]'));
  assert.ok(!root.textContent.includes("检查 HTTP(S)"));
});
