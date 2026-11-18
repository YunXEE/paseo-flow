type Target = { id:string; cwd:string; workspaceId?:string|null };
/** Resolve once per distinct directory. A late result must never attach a pill to a moved or archived session. */
export function gitPillTargets(probe:(cwd:string)=>Promise<boolean>,show:(t:Target)=>void,hide:(id:string)=>void) {
  const targets=new Map<string,Target>();
  const queries=new Map<string,Promise<boolean>>();
  let stopped=false;
  function check(t:Target) {
    if(!t.workspaceId || !t.cwd){remove(t.id);return;}
    const before=targets.get(t.id);
    if(before && (before.cwd!==t.cwd || before.workspaceId!==t.workspaceId))hide(t.id);
    targets.set(t.id,t);
    let request=queries.get(t.cwd);
    if(!request){request=probe(t.cwd);queries.set(t.cwd,request);void request.catch(()=>{if(queries.get(t.cwd)===request)queries.delete(t.cwd);});}
    void request.then(ok=>{if(stopped||targets.get(t.id)!==t||queries.get(t.cwd)!==request)return;if(ok)show(t);else hide(t.id);},()=>{});
  }
  function remove(id:string){targets.delete(id);hide(id);}
  function refresh(){queries.clear();for(const t of targets.values())check(t);}
  return {check,remove,refresh,dispose(){stopped=true;targets.clear();queries.clear();}};
}
