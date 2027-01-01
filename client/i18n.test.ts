import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";
import { attachI18n, shortDate, tr, trText } from "./i18n";
import { en } from "./i18n-en";
import { runError } from "./run-labels";

const han = /[一-鿿]/;
const files = [...readdirSync("client").filter(f => /\.tsx?$/.test(f) && !/\.test\./.test(f) && !/^i18n/.test(f)).map(f => "client/" + f), "index.client.tsx"];
const sources = files.map(file => {
  const text = readFileSync(file, "utf8");
  return { file, lines: text.split("\n"), sf: ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS) };
});
const slots = (text: string) => [...new Set([...text.matchAll(/\{(\w+)(?::[^{}]*)?\}/g)].map(m => m[1]))].sort();
const isString = (n: ts.Node): n is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n);
const called = (n: ts.Node, names: string[]): n is ts.CallExpression => ts.isCallExpression(n) && ts.isIdentifier(n.expression) && names.includes(n.expression.text);
const english = (locale: string) => attachI18n({ i18n: { locale } as never });

test("every interface text in client code has English that uses only its placeholders", () => {
  const missing: string[] = [];
  for (const { sf } of sources) (function visit(n: ts.Node) {
    if (called(n, ["tr"]) && n.arguments[0] && isString(n.arguments[0])) {
      const key = n.arguments[0].text;
      if (en[key] === undefined) missing.push(key);
      else assert.ok(slots(en[key]).every(slot => slots(key).includes(slot)), key);
    }
    ts.forEachChild(n, visit);
  })(sf);
  assert.deepEqual(missing, []);
  // English may leave out a value the Chinese shows, such as a count beside a short tab title, but never adds one.
  for (const [key, value] of Object.entries(en)) {
    assert.ok(slots(value).every(slot => slots(key).includes(slot)), key);
    assert.ok(!han.test(value), "English has Chinese: " + key);
  }
});

test("Chinese in client code is translated, a label table, or marked as data", () => {
  const raw: string[] = [];
  for (const { file, lines, sf } of sources) (function visit(n: ts.Node) {
    if (called(n, ["tr", "trText"]) || (ts.isCallExpression(n) && /^console\./.test(n.expression.getText(sf)))) return;
    const text = isString(n) ? n.text : ts.isJsxText(n) || ts.isTemplateExpression(n) ? n.getText(sf) : "";
    if (han.test(text)) {
      const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line;
      const marked = /i18n-ignore/.test(lines[line]) || /i18n-ignore/.test(lines[line - 1] ?? "");
      let inFunction = false;
      for (let p = n.parent; p; p = p.parent) if (ts.isFunctionLike(p)) { inFunction = true; break; }
      const p = n.parent;
      const compared = (ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(p.operatorToken.kind))
        || (ts.isCallExpression(p) && ts.isPropertyAccessExpression(p.expression) && ["startsWith", "endsWith", "includes"].includes(p.expression.name.text));
      // Module tables keep Chinese values and are translated where they are shown, so each one needs English.
      const table = !inFunction && isString(n) && en[n.text] !== undefined;
      if (!marked && !compared && !table && !ts.isImportDeclaration(p)) raw.push(file + ":" + (line + 1) + " " + text.trim().slice(0, 40));
      return;
    }
    ts.forEachChild(n, visit);
  })(sf);
  assert.deepEqual(raw, []);
});

test("names in a list are separated the way the app language does it", () => {
  const raw = sources.flatMap(({ file, lines }) => lines.flatMap((line, index) => /join\("[、，；]"\)/.test(line) ? [file + ":" + (index + 1)] : []));
  assert.deepEqual(raw, []);
});

test("English text fills values, plurals and the meaning of a repeated Chinese word", () => {
  english("en");
  try {
    assert.equal(tr("新建工作树"), "New worktree");
    assert.equal(tr("{count} 个文件", { count: 1 }), "1 file");
    assert.equal(tr("{count} 个文件", { count: 3 }), "3 files");
    assert.equal(tr("已交付 {done}/{total} 项 · 待验收 {pending} 个节点", { done: 0, total: 2, pending: 1 }), "0/2 items delivered · 1 node awaiting review");
    assert.equal(["Laptop", "Desktop"].join(tr("、")), "Laptop, Desktop");
    assert.equal(tr("删除"), "Delete");
    assert.equal(tr("删除@@status"), "Deleted");
    assert.equal(tr("一段还没有英文的话"), "一段还没有英文的话");
  } finally { english("zh-CN"); }
  assert.equal(tr("删除@@status"), "删除");
  assert.equal(tr("{count} 个文件", { count: 3 }), "3 个文件");
});

test("daemon messages are translated by template and keep names and unknown causes", () => {
  english("en");
  try {
    assert.equal(trText("请为「新节点」选择新建工作树的项目"), "Choose the project for the new worktree of “新节点”");
    assert.equal(trText("加锁「Art/Ship.fbx」失败：missing protocol\n解锁「Art/Old.png」失败：lock not found"),
      "Couldn't lock “Art/Ship.fbx”: missing protocol\nCouldn't unlock “Art/Old.png”: lock not found");
    assert.equal(trText("请为「测试结果」选择 Webhook 来源"), "Choose a webhook source for “测试结果”");
    assert.equal(trText("阻断 · 命令超时\n需要你处理：请在运行主机安装并登录 GitHub CLI (gh)"),
      "Blocked · The command timed out\nWhat you need to do: Install GitHub CLI (gh) on the run host and sign in");
    assert.equal(trText("更新运行图 · 新增 2 个节点，新增 1 条连线"), "Run graph updated · added 2 nodes, added 1 connection");
    assert.equal(trText("更新运行图 · 更新 Flow 目标，更新建议子代理"), "Run graph updated · updated the flow goal, updated suggested subagents");
    assert.equal(trText("读取项目失败。工作区目录不可用"), "Couldn't read projects. The workspace folder isn't available");
    assert.equal(trText("阻断 · 缺少上游交付，请恢复来源"), "Blocked · An upstream delivery is missing. Restore its source");
    assert.equal(trText("第 2 条缺少实际证据，请提供位置、数据或核对结果"), "Criterion 2 has no actual evidence. Give a location, data or a check result");
    assert.equal(trText("GitHub 合并受阻 · BLOCKED\n未解决的审查线程：2"), "GitHub merge blocked · BLOCKED\nUnresolved review threads: 2");
    assert.equal(trText("connect ECONNREFUSED 127.0.0.1:6767"), "connect ECONNREFUSED 127.0.0.1:6767");
    assert.equal(trText("某个 Agent 写的话，含逗号，也原样保留"), "某个 Agent 写的话，含逗号，也原样保留");
    assert.equal(trText("测试通过；会话 ID：a1"), "测试通过；会话 ID：a1");
  } finally { english("zh-CN"); }
  assert.equal(trText("新增 2 个节点"), "新增 2 个节点");
});

test("a run's end error names every failure in English and stays as written in Chinese", () => {
  const error = "结束运行时有会话或工作区没能归档，Flow 每分钟重试一次：会话 a1：主机尚未确认归档；工作区 w1：The worktree has uncommitted changes；" +
    "工作区 w2：Stop the terminal first\nThe branch isn't merged；工作区 w3：主机尚未确认归档，请重试；会话 a2：timeout";
  assert.equal(runError(error), error);
  english("en");
  try {
    assert.equal(runError(error), "Some sessions or workspaces couldn't be archived when the run ended. Flow retries every minute: " +
      "session a1: The host hasn't confirmed archiving; workspace w1: The worktree has uncommitted changes; " +
      "workspace w2: Stop the terminal first\nThe branch isn't merged; workspace w3: The host hasn't confirmed archiving. Try again; session a2: timeout");
    assert.equal(runError("工作区目录不可用"), "The workspace folder isn't available");
    assert.equal(runError(undefined), "");
  } finally { english("zh-CN"); }
});

test("dates follow the app language and show the year only when it differs", () => {
  const now = new Date(2026, 11, 12);
  const at = new Date(2026, 2, 4, 9, 5);
  assert.equal(shortDate(at, true, now), "3月4日 09:05");
  assert.equal(shortDate(new Date(2025, 2, 4), false, now), "2025年3月4日");
  english("en-US");
  try {
    assert.equal(shortDate(at, true, now), "Mar 4 09:05");
    assert.equal(shortDate(new Date(2025, 2, 4), false, now), "Mar 4, 2025");
  } finally { english("zh-CN"); }
});
