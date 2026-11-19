import type { ProjectRef } from "@getpaseo/plugin/client";
import { projectIconRpc } from "../shared/project-icon";
import type { SidebarProject } from "./sidebar-display";
import { hostRpcSources } from "./host-rpc";

type IconReader = (project: string) => Promise<string | null>;
export interface ProjectArtwork { identity: string; image: string | null }
export interface PlacementArtwork extends ProjectArtwork { custom: boolean }

// Paseo 0.16 desktop/web persists verified host artwork in this versioned cache. It lets
// placements without a CoCo installation reuse their native icon. Never create or write it.
type NativeEntry = { serverId: string; projectId: string; revision: string; icon: { mimeType: string; data: string } | null };
let nativeRead: Promise<NativeEntry[]> | undefined;
async function readDesktopCache(): Promise<NativeEntry[]> {
  const storage = globalThis.indexedDB;
  const name = "paseo-project-icon-cache", store = "key-value";
  if (!storage?.databases || !(await storage.databases()).some(db => db.name === name)) return [];
  return new Promise((resolve, reject) => {
    const open = storage.open(name);
    open.onupgradeneeded = () => open.transaction?.abort();
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const get = db.transaction(store, "readonly").objectStore(store).get("@paseo:project-icon-cache");
        get.onerror = () => reject(get.error);
        get.onsuccess = () => {
          try {
            const saved = typeof get.result === "string" && JSON.parse(get.result);
            resolve(saved?.version === 1 && Array.isArray(saved.entries) ? saved.entries : []);
          } catch { resolve([]); }
        };
      } catch { resolve([]); }
      finally { db.close(); }
    };
  });
}

export async function readPlacementArtwork(ref: ProjectRef, revision: string | undefined, routed: IconReader) {
  const owner = hostRpcSources.get(ref.hostId);
  if (owner) {
    try { return (await owner(projectIconRpc, {host: ref.hostId, project: ref.id})).image; }
    catch (error) {
      const cached = await cachedArtwork(ref, revision);
      if (cached !== undefined) return cached;
      throw error;
    }
  }
  const cached = await cachedArtwork(ref, revision);
  return cached !== undefined ? cached : routed(ref.id);
}
async function cachedArtwork(ref: ProjectRef, revision: string | undefined): Promise<string | null | undefined> {
  if (!revision) return;
  nativeRead ??= readDesktopCache().catch(() => []).finally(() => { nativeRead = undefined; });
  const entry = (await nativeRead).find(e => e?.serverId === ref.hostId && e.projectId === ref.id && e.revision === revision);
  if (entry?.icon === null) return null;
  if (entry?.icon && typeof entry.icon.data === "string" && /^image\/[a-z0-9.+-]+$/i.test(entry.icon.mimeType))
    return "data:" + entry.icon.mimeType + ";base64," + entry.icon.data;
}

export function selectProjectArtwork(project: SidebarProject, artworks: ReadonlyMap<string, PlacementArtwork>, preferredHost?: string): ProjectArtwork {
  const first = project.placements[0];
  // Paseo colors by equivalence when a project is merged, and by (host, projectId) for
  // distinct checkouts of the same origin on a host. Display names don't identify artwork.
  const identity = (project.key.startsWith("project:") && first.identity) || artworks.get(first.key)?.identity || first.key;
  let image: string | null = null, best = -1;
  for (const p of project.placements) {
    const art = artworks.get(p.key);
    if (!art?.image) continue;
    const rank = (p.hostId === preferredHost ? 2 : 0) + (art.custom ? 1 : 0);
    if (rank > best) { image = art.image; best = rank; }
  }
  return { identity, image };
}
