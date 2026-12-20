import { createHash, randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { materialSchema, type Grant, type Material, type MaterialFile } from "../shared/flow-exchange";
import { verifyCopy } from "./flow-inputs";
import { type ExchangeAccess } from "./flow-exchange-access";
import { ExchangeChannel, Offline } from "./flow-exchange-channel";
import { locateFile, transferBytes, type Verified } from "./flow-materials";

const digest=(value:string)=>createHash("sha256").update(value).digest("hex");
function absent(error:unknown) { return (error as NodeJS.ErrnoException)?.code==="ENOENT"; }

/** Files from a previous grant do not satisfy another grant, even for the same run and content. */
export class FlowTransfer {
  private readonly active=new Map<string,Promise<Verified & {cached:boolean}>>();
  private readonly manifests=new Map<string,Promise<{records:Material[];cached:boolean}>>();
  constructor(private readonly directory:string,private readonly access:ExchangeAccess,private readonly channel:ExchangeChannel) {}
  private folder(g:Grant) { return join(this.directory,"received",digest(g.token)); }
  private path(g:Grant,file:MaterialFile) {return join(this.folder(g),digest(file.fileRef));}
  get busy() { return !!(this.active.size || this.manifests.size); }

  async manifest(g:Grant) {
    this.access.require(g);
    const existing=this.manifests.get(g.token);
    if (existing) return existing;
    const task=this.fetchManifest(g).finally(()=>this.manifests.delete(g.token));
    this.manifests.set(g.token,task);
    return task;
  }
  private async fetchManifest(g:Grant) {
    const folder=this.folder(g),index=join(folder,"manifest.json");
    try {
      const {records}=await this.channel.send(g,{type:"manifest",filter:{}});
      this.access.require(g);
      await mkdir(folder,{recursive:true,mode:0o700});
      const temp=join(folder,randomUUID()+".tmp");
      try {
        await writeFile(temp,JSON.stringify(records),{flag:"wx",mode:0o600});
        await rename(temp,index);
      } finally { await rm(temp,{force:true}); }
      this.access.require(g);
      return {records,cached:false};
    } catch (error) {
      if (!(error instanceof Offline)) throw error;
      const records=await this.saved(g);
      this.access.require(g);
      return {records,cached:true};
    }
  }
  private async saved(g:Grant) {
    const index=join(this.folder(g),"manifest.json");
    try {
      const list=materialSchema.array().parse(JSON.parse(await readFile(index,"utf8")));
      if (list.some(r=>r.host!==g.host || r.run!==g.run)) throw Error("本地清单来源不符");
      return list;
    } catch (error) { if (absent(error)) throw new Offline(); throw error; }
  }
  async cached(g:Grant,file:MaterialFile) {
    this.access.require(g);
    const path=this.path(g,file);
    try { await verifyCopy(path,file.sha256,file.bytes); }
    catch (error) { if (absent(error)) throw new Offline(); throw error; }
    await chmod(path,0o400);
    this.access.require(g);
    return {path,bytes:file.bytes,sha256:file.sha256,name:basename(file.name),cached:true};
  }
  async file(g:Grant,file:MaterialFile) {
    this.access.require(g);
    const path=this.path(g,file);
    const existing=this.active.get(path);
    if (existing) return existing;
    const task=this.get(g,file).finally(()=>this.active.delete(path));
    this.active.set(path,task);
    return task;
  }
  private async get(g:Grant,file:MaterialFile) {
    try {
      const cached=await this.cached(g,file);
      this.access.transfer(g,file.fileRef,false);
      return cached;
    } catch (error) { if (!(error instanceof Offline)) throw error; }
    if (!this.channel.connected(g.host)) throw new Offline();
    this.access.require(g);
    this.access.transfer(g,file.fileRef,true);
    const path=this.path(g,file),temp=path+".part";
    await mkdir(this.folder(g),{recursive:true,mode:0o700});
    try {
      const stat=await lstat(temp).catch(error=>{if (absent(error)) return null; throw error;});
      if (stat && (!stat.isFile() || stat.nlink!==1 || stat.size>file.bytes)) throw Error("暂存文件无效");
      let offset=stat?.size??0;
      const handle=await open(temp,stat?"r+":"wx",0o600);
      try {
        // A zero-byte file still needs a successful source authorization and version check.
        do {
          const {chunk,total}=await this.channel.send(g,{type:"chunk",fileRef:file.fileRef,offset});
          const data=Buffer.from(chunk,"base64");
          if (data.toString("base64")!==chunk || total!==file.bytes || data.length!==Math.min(transferBytes,total-offset))
            throw Error("原件分块长度或版本不符");
          if ((await handle.write(data,0,data.length,offset)).bytesWritten!==data.length) throw Error("暂存交付原件失败");
          offset+=data.length;
        } while (offset<file.bytes);
        await handle.sync();
      } finally {await handle.close();}
      await verifyCopy(temp,file.sha256,file.bytes);
      this.access.require(g);
      await chmod(temp,0o400);
      await rename(temp,path);
      this.access.require(g);
      this.access.transfer(g,file.fileRef,false);
      return {path,sha256:file.sha256,bytes:file.bytes,name:basename(file.name),cached:false};
    } catch (error) {
      // Only a broken relay permits a resume. A mismatched or revoked payload is never reused.
      if (!(error instanceof Offline)) {
        this.access.transfer(g,file.fileRef,false);
        await rm(temp,{force:true});
      }
      throw error;
    }
  }
  async resume(self:string,host:string) {
    const grants=this.access.grants(self).filter(g=>g.host===host);
    for (const pending of this.access.downloads) {
      const g=grants.find(g=>g.token===pending.token);
      if (!g) continue;
      try {
        const {file}=locateFile(await this.saved(g),pending.fileRef);
        await this.file(g,file);
      } catch (error) {
        if (error instanceof Offline) return;
        this.access.transfer(g,pending.fileRef,false);
      }
    }
  }
}
