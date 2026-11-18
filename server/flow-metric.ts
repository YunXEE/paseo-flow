import { open, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { evidenceSchema, evaluate, type Rule } from "../shared/flow";
export async function readMetric(cwd: string, rule: Rule) {
  const name=rule.file.trim();
  if (!name || isAbsolute(name) || !/\.json$/i.test(name)) throw Error("请指定仓库内的相对 JSON 文件");
  const root=await realpath(cwd);
  const target=await realpath(resolve(root,name));
  const sub=relative(root,target);
  if (!sub || sub===".." || sub.startsWith(".."+sep) || isAbsolute(sub)) throw Error("指标文件位于项目范围外");
  const f=await open(target,"r");
  try {
    const stat=await f.stat();
    if (!stat.isFile() || stat.size>1024*1024) throw Error("指标文件必须是小于 1 MiB 的普通 JSON");
    const data=evidenceSchema.parse(JSON.parse((await f.readFile("utf8")).replace(/^\uFEFF/,"")));
    return evaluate(rule,data);
  } finally { await f.close(); }
}
