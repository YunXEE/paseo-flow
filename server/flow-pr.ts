import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import { parseGitHubPullRequest } from "../shared/external-webhook";

const exec = promisify(execFile);
const sha = z.string().regex(/^[a-f0-9]{40}$/i);
const snapshot = z.object({
  state:z.enum(["OPEN","CLOSED","MERGED"]), isDraft:z.boolean(),
  mergeStateStatus:z.string(), headRefOid:sha, baseRefName:z.string(),
  statusCheckRollup:z.array(z.object({name:z.string().optional(),context:z.string().optional(),
    status:z.string().optional(),state:z.string().optional(),conclusion:z.string().nullable().optional(),
    detailsUrl:z.string().nullish(),targetUrl:z.string().nullish()})).nullish(),
});
export type PullRequestSnapshot = z.infer<typeof snapshot>;

async function gh(args: string[]) {
  const {stdout}=await exec("gh",args,{timeout:12000,maxBuffer:2*1024*1024,windowsHide:true,
    env:{...process.env,GH_PROMPT_DISABLED:"1",GH_NO_UPDATE_NOTIFIER:"1"}});
  return stdout;
}

type PullRequestEvidence = PullRequestSnapshot & {threads?:string[]};
export type PullRequestService = {read(url:string):Promise<PullRequestEvidence>;merge(url:string,head:string,base:string):Promise<void>};

export function selectMergeMethod(repository:Record<string,unknown>, allowedMethods:string[][]) {
  const methods = [
    ["merge", "allow_merge_commit"],
    ["squash", "allow_squash_merge"],
    ["rebase", "allow_rebase_merge"],
  ] as const;
  return methods.find(([method, setting]) => repository[setting]===true &&
    allowedMethods.every(allowed=>allowed.includes(method)))?.[0];
}

export const githubPullRequests: PullRequestService = {
  async read(url) {
    const {repo,number}=parseGitHubPullRequest(url);
    const pr=snapshot.parse(JSON.parse(await gh(["pr","view",url,"--json",Object.keys(snapshot.shape).join(",")])));
    if (pr.mergeStateStatus!=="BLOCKED") return pr;
    const [owner,name]=repo.split("/");
    const query="query($owner:String!,$name:String!,$number:Int!,$endCursor:String){repository(owner:$owner,name:$name){pullRequest(number:$number){headRefOid reviewThreads(first:100,after:$endCursor){pageInfo{hasNextPage endCursor} nodes{id isResolved}}}}}";
    const schema=z.array(z.object({data:z.object({repository:z.object({pullRequest:z.object({
      headRefOid:sha,reviewThreads:z.object({nodes:z.array(z.object({id:z.string(),isResolved:z.boolean()}))}),
    })})})}));
    const pages=schema.parse(JSON.parse(await gh(["api","graphql","--paginate","--slurp","-f","query="+query,
      "-f","owner="+owner,"-f","name="+name,"-F","number="+number])));
    const observed=pages.map(page=>page.data.repository.pullRequest);
    if(observed.some(page=>page.headRefOid!==pr.headRefOid)) return {...pr,mergeStateStatus:"UNKNOWN"};
    return {...pr,threads:observed.flatMap(page=>page.reviewThreads.nodes.filter(thread=>!thread.isResolved).map(thread=>thread.id)).sort()};
  },
  async merge(url,head,base) {
    const {repo}=parseGitHubPullRequest(url);
    const [methods,rules]=await Promise.all([
      gh(["api","repos/"+repo]).then(value=>z.record(z.string(),z.unknown()).parse(JSON.parse(value))),
      gh(["api","repos/"+repo+"/rules/branches/"+encodeURIComponent(base)]).then(value=>z.array(z.object({
        type:z.string(),parameters:z.object({allowed_merge_methods:z.array(z.string()).optional()}).nullish(),
      })).parse(JSON.parse(value))),
    ]);
    const allowed=rules.flatMap(rule=>{
      const methods=rule.parameters?.allowed_merge_methods;
      return rule.type==="pull_request" && methods?.length ? [methods] : [];
    });
    const method=selectMergeMethod(methods,allowed);
    if (!method) throw Error("找不到目标分支允许的合并方式");
    await gh(["pr","merge",url,"--"+method,"--match-head-commit",sha.parse(head)]);
  },
};

export function evaluatePullRequest(pr: PullRequestEvidence) {
  if (pr.state==="MERGED") return {kind:"merged" as const,detail:"GitHub 已确认 PR 合并"};
  if (pr.state==="CLOSED") return {kind:"waiting" as const,detail:"PR 已关闭，等待重新打开"};
  if (pr.isDraft) return {kind:"waiting" as const,detail:"等待 PR 标记为可审查"};
  if (["CLEAN","HAS_HOOKS","UNSTABLE"].includes(pr.mergeStateStatus))
    return {kind:"ready" as const,detail:"GitHub 允许合并"};
  const checks=pr.statusCheckRollup??[];
  const failures=checks.filter(check=>["FAILURE","TIMED_OUT","ACTION_REQUIRED","STARTUP_FAILURE","CANCELLED","ERROR"].includes(check.conclusion??check.state??""))
    .map(check=>(check.name??check.context??"GitHub 检查")+" "+(check.detailsUrl??check.targetUrl??"")).sort();
  const pending=checks.some(check=>["PENDING","EXPECTED","QUEUED","IN_PROGRESS","WAITING","REQUESTED"].includes(check.status??check.state??""));
  const threads=pr.threads??[];
  if (pr.mergeStateStatus==="BLOCKED" && !failures.length && !threads.length && pending)
    return {kind:"waiting" as const,detail:"等待 GitHub 检查完成"};
  if (["BLOCKED","DIRTY","BEHIND"].includes(pr.mergeStateStatus))
    return {kind:"blocked" as const,key:[pr.headRefOid,pr.mergeStateStatus,...threads,...failures].join("\n"),
      detail:["GitHub 合并受阻 · "+pr.mergeStateStatus,threads.length?"未解决的审查线程："+threads.length:"",...failures].filter(Boolean).join("\n")};
  return {kind:"waiting" as const,detail:"等待 GitHub 确定合并状态"};
}
