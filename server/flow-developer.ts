import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { type DevTarget } from "../shared/flow-developer";

const exec=promisify(execFile);
const origin="https://github.com/YunXEE/paseo-flow.git";

// The managed Git installation is the development channel. Never change the user's source.
export function managedRevision(entries:readonly {id:string;status:string;installation?:{
  identity?:{kind?:string;remote?:string;pluginPath?:string};currentRevision?:string
}}[]) {
  const item=entries.find(p=>p.id==="paseo-flow");
  const identity=item?.installation?.identity, revision=item?.installation?.currentRevision;
  if(item?.status==="running" && identity?.kind==="git" && identity.pluginPath==="." &&
    identity.remote===origin && revision && /^[a-f0-9]{40}$/.test(revision))return revision;
}

export function latestDev(refs:string):DevTarget {
  const choices=[...refs.matchAll(/^([a-f0-9]{40})\trefs\/heads\/(dev\/(\d+)\.(\d+)\.(\d+))\r?$/gm)];
  choices.sort((a,b)=> Number(b[3])-Number(a[3]) || Number(b[4])-Number(a[4]) || Number(b[5])-Number(a[5]));
  if(!choices.length)throw Error("No dev/x.y.z branch found");
  return {branch:choices[0][2],revision:choices[0][1]};
}

const env:NodeJS.ProcessEnv={...process.env,GIT_TERMINAL_PROMPT:"0"};
delete env.PASEO_HOST;
delete env.PASEO_URL;
const cwd=process.env.PASEO_HOME || join(homedir(),".paseo");
async function paseo(revision?:string) {
  // All CLI arguments are fixed except the validated, server-resolved commit.
  if(revision!==undefined && !/^[a-f0-9]{40}$/.test(revision))throw Error("Invalid Git revision");
  const args=revision ? ["plugin","update","paseo-flow","--ref",revision,"--json"] : ["plugin","ls","paseo-flow","--json"];
  const options={cwd,env,windowsHide:true,timeout:revision?180000:12000,maxBuffer:1024*1024};
  if(process.platform==="win32"){
    const bundled=join(process.env.ProgramFiles||"C:\\Program Files","Paseo","resources","bin","paseo.cmd");
    const cli=process.env.PASEO_CLI|| (existsSync(bundled)?bundled:join(homedir(),".local","bin","paseo.cmd"));
    if(!existsSync(cli)||/[&|<>"%\r\n^!]/.test(cli))throw Error("Paseo CLI unavailable");
    return (await exec("cmd.exe",["/d","/s","/c",'""'+cli+'" '+args.join(" ")+'"'],{...options,windowsVerbatimArguments:true})).stdout;
  }
  const cli=[process.env.PASEO_CLI,join(homedir(),".local/bin/paseo"),"/Applications/Paseo.app/Contents/Resources/bin/paseo","/usr/local/bin/paseo"]
    .find((path):path is string=>!!path && existsSync(path)) ?? "paseo";
  return (await exec(cli,args,options)).stdout;
}
async function installed(){ return managedRevision(JSON.parse(await paseo())); }
async function resolveLatest(){
  const {stdout}=await exec("git",["ls-remote","--heads",origin,"refs/heads/dev/*"],{cwd,env,windowsHide:true,timeout:20000});
  return latestDev(stdout);
}

export class DevUpdates {
  private current?: Promise<string|undefined>;
  private updating?:string;
  private failed?:string;
  constructor(private read=installed,private resolve=resolveLatest,private update=paseo){}
  // A managed update creates a fresh plugin process. Retry transient CLI failures.
  async revision(){
    try{
      const revision=await (this.current??=this.read());
      if(!revision)this.current=undefined;
      return revision;
    }
    catch(error){this.current=undefined;throw error;}
  }
  async status(){
    return {revision:await this.revision(),updating:this.updating,failed:this.failed};
  }
  async latest(){
    if(!await this.revision())throw Error("Flow requires a managed Git installation");
    return this.resolve();
  }
  async queue(target:DevTarget){
    const latest=await this.latest();
    if(latest.branch!==target.branch || latest.revision!==target.revision)throw Error("Dev branch changed. Retry the update.");
    if(await this.revision()===latest.revision)return "current" as const;
    if(this.updating && this.updating!==latest.revision)throw Error("Flow update already running");
    if(!this.updating){
      this.failed=undefined;
      this.updating=latest.revision;
      // Reply before Paseo unloads this plugin. A queue acknowledgement never certifies installation.
      setTimeout(()=>{void this.update(latest.revision).then(async()=>{
        this.current=undefined;
        if(await this.revision()!==latest.revision)this.failed=latest.revision;
      }).catch(()=>{this.failed=latest.revision;}).finally(()=>{this.updating=undefined;});},750).unref();
    }
    return "queued" as const;
  }
}
