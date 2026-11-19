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
