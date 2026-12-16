import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import { repoPattern, type GitHubSource } from "../shared/external-webhook";

const execute = promisify(execFile);
const headSchema = z.string().regex(/^[0-9a-f]{40,64}$/i);
const recordSchema = z.object({
  id: z.number().int().positive().safe(), name: z.string(), sha: headSchema,
  status: z.string(), conclusion: z.string().nullable(), at: z.string().nullable(),
});
type Read = (endpoint: string, projection: string) => Promise<unknown>;

const readFromGitHub: Read = async (endpoint, projection) => {
  try {
    const { stdout } = await execute("gh", ["api", "--hostname", "github.com", endpoint, "--jq", projection], {
      timeout: 8000, windowsHide: true, maxBuffer: 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: "1" },
    });
    return JSON.parse(stdout);
  } catch (err) {
    const error = err as { code?: string; stderr?: string };
    if (error.code === "ENOENT") throw Error("请在运行主机安装并登录 GitHub CLI (gh)");
    throw Error("无法读取 GitHub 检查，请核对本机 gh 登录、仓库和编号。" + (error.stderr?.trim().split("\n")[0]?.slice(0,240) ?? ""));
  }
};

export interface GitHubCheck {
  sha: string; result: "success" | "failure" | "pending"; detail: string; url: string;
  id?: number; at?: string;
}
export async function readGitHubCheck(source: GitHubSource, read: Read = readFromGitHub): Promise<GitHubCheck> {
  if (!repoPattern.test(source.repo)) throw Error("GitHub 仓库名称无效");
  const base = "repos/" + source.repo;
  const link = "https://github.com/" + source.repo;
  let record: z.infer<typeof recordSchema>, url: string;
  if (source.runId) {
    const payload = await read(base + "/actions/runs/" + source.runId,
      "{id,name,sha:.head_sha,status,conclusion,at:.updated_at} | @json");
    record = recordSchema.parse(payload);
    if (record.id !== source.runId) throw Error("GitHub 返回的 Actions 编号不匹配");
    url = link + "/actions/runs/" + source.runId;
  } else {
    if (!source.pr || !source.check) throw Error("请输入 PR 编号和检查的准确名称");
    const readHead = async () => headSchema.parse(await read(base + "/pulls/" + source.pr, ".head.sha | @json"));
    const sha = await readHead();
    const payload = await read(base + "/commits/" + sha + "/check-runs?filter=latest&per_page=100&check_name=" + encodeURIComponent(source.check),
      "{total:.total_count, checks:[.check_runs[] | {id,name,sha:.head_sha,status,conclusion,at:.completed_at}]} | @json");
    const { total, checks } = z.object({ total: z.number().int(), checks: z.array(recordSchema) }).parse(payload);
    const matching = checks.filter(c => c.sha === sha && c.name === source.check);
    url = link + "/pull/" + source.pr + "/checks";
    if (matching.length !== 1 || total > checks.length) return { sha, result: "pending", url,
      detail: matching.length || total > checks.length ? "当前提交有多个同名检查，可改用具体的 Actions 运行链接" : "当前提交还没有名为「" + source.check + "」的检查" };
    record = matching[0];
    if (record.status === "completed" && await readHead() !== sha) return { sha, result: "pending", url, detail: "PR 在读取期间有新提交，继续等待" };
  }
  const result = record.status !== "completed" ? "pending" : record.conclusion === "success" ? "success"
    : ["failure", "timed_out", "startup_failure"].includes(record.conclusion ?? "") ? "failure" : "pending";
  return { result, id: record.id, sha: record.sha, at: record.at ?? undefined, url,
    detail: record.name + " · " + (record.conclusion ?? record.status) + " · " + record.sha.slice(0, 8) };
}
/** A run URL identifies one run. Its status and every required job come from GitHub. */
export async function verifyActions(value:string,rule:{repo:string;workflow:string;jobs:string[]},sha:string,read:Read=readFromGitHub) {
  const match=/^https:\/\/github\.com\/([^/]+\/[^/]+)\/actions\/runs\/([1-9]\d*)\/?$/i.exec(value);
  if(!match || !repoPattern.test(rule.repo) || match[1].toLowerCase()!==rule.repo.toLowerCase() ||
    !Number.isSafeInteger(Number(match[2])) || !rule.jobs.length)throw Error("请提供指定仓库的 GitHub Actions 运行链接和必需任务");
  const id=Number(match[2]),endpoint="repos/"+rule.repo+"/actions/runs/"+id;
  const inspect=async()=>{
    const run=z.object({id:z.literal(id),repo:z.string(),path:z.literal(rule.workflow),head_sha:z.literal(sha),
      run_attempt:z.number().int().positive(),status:z.string(),conclusion:z.string().nullable()})
      .parse(await read(endpoint,"{id,repo:.repository.full_name,path,head_sha,run_attempt,status,conclusion} | @json"));
    if(run.repo.toLowerCase()!==rule.repo.toLowerCase() || run.status!=="completed" || run.conclusion!=="success")
      throw Error("本次 CI 尚未成功 · "+(run.conclusion??run.status));
    return run.run_attempt;
  };
  const attempt=await inspect();
  const result=z.object({total_count:z.number(),jobs:z.array(z.object({name:z.string(),run_id:z.literal(id),
    head_sha:z.literal(sha),run_attempt:z.literal(attempt),status:z.string(),conclusion:z.string().nullable()}))})
    .parse(await read(endpoint+"/attempts/"+attempt+"/jobs?per_page=100",
      "{total_count,jobs:[.jobs[]|{name,run_id,head_sha,run_attempt,status,conclusion}]} | @json"));
  if(result.total_count!==result.jobs.length)throw Error("CI 返回的任务不完整");
  for(const name of rule.jobs){
    const matches=result.jobs.filter(job=>job.name===name);
    if(matches.length!==1 || matches[0].status!=="completed" || matches[0].conclusion!=="success")
      throw Error("CI 任务缺失、重复或未通过 · "+name);
  }
  if(attempt!==await inspect())throw Error("CI 已重新执行，请核对最新运行");
  return {sha,attempt,jobs:rule.jobs};
}
