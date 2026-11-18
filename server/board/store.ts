import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import fs from "node:fs/promises";
import path from "node:path";
import type { PaseoApi } from "@getpaseo/client";
import {
  BOARD_DATA_FILE,
  BoardSchema,
  type Board,
  type BoardSettings,
  type BoardSnapshot,
  type GitHistory,
  type GitState,
  type SaveBoardResult,
} from "../../shared/board";
import { buildDefaultBoard } from "./defaults";
import {
  commitBoard,
  ensureRepo,
  GitError,
  normalizeDataPath,
  readCommittedFile,
  readCommits,
  readGitState,
} from "./git";
import { readInventory } from "./inventory";

const AUTHOR_NAME = "Paseo System Board";
const AUTHOR_EMAIL = "system-board@paseo.local";

export interface StoreConfig {
  repoPath: string;
  dataPath: string;
  autoCommit: boolean;
}

export function resolveStoreConfig(settings: BoardSettings): StoreConfig {
  return {
    repoPath: settings.repoPath.trim() || process.env.PASEO_BOARD_REPO ||
      (process.platform === "win32" && existsSync("D:/Dev/GitProjects/paseo-system-board-data/board.json")
        ? "D:/Dev/GitProjects/paseo-system-board-data" : path.join(process.env.PASEO_HOME || path.join(homedir(),".paseo"),"flow-workbench","system-board")),
    dataPath: normalizeDataPath(BOARD_DATA_FILE),
    autoCommit: settings.autoCommit,
  };
}

function contentRevision(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

async function readBoardFile(config: StoreConfig): Promise<{
  board: Board;
  revision: string;
  content: string;
} | null> {
  const file = path.join(config.repoPath, config.dataPath);
  try {
    const content = await fs.readFile(file, "utf8");
    const board = BoardSchema.parse(JSON.parse(content));
    return { board, revision: contentRevision(content), content };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function writeBoardFile(config: StoreConfig, board: Board): Promise<{
  content: string;
  revision: string;
}> {
  const file = path.join(config.repoPath, config.dataPath);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const content = `${JSON.stringify(board, null, 2)}\n`;
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(temporary, content, "utf8");
  try {
    await fs.rename(temporary, file);
  } catch {
    await fs.writeFile(file, content, "utf8");
    await fs.unlink(temporary).catch(() => undefined);
  }
  return { content, revision: contentRevision(content) };
}

async function safeGitState(config: StoreConfig): Promise<GitState> {
  try {
    return await readGitState(config.repoPath, config.dataPath);
  } catch (error) {
    return {
      repoPath: config.repoPath,
      dataPath: config.dataPath,
      branch: null,
      head: null,
      dirty: false,
      remote: null,
      error: error instanceof Error ? error.message : String(error),
      lastCommit: null,
    };
  }
}

async function commitIfNeeded(config: StoreConfig, message: string): Promise<void> {
  if (!config.autoCommit) return;
  try {
    await commitBoard(config.repoPath, config.dataPath, message, AUTHOR_NAME, AUTHOR_EMAIL);
  } catch (error) {
    console.error("[system-board] git commit failed", error);
  }
}

function cleanMessage(input: string | undefined): string {
  const message = (input ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  return message || "board: update";
}

function normalizeBoard(board: Board): Board {
  const ids = new Set<string>();
  const systems = board.systems
    .filter((system) => {
      if (ids.has(system.id)) return false;
      ids.add(system.id);
      return true;
    })
    .map((system) => ({
      ...system,
      progressDone:
        system.progressTotal > 0
          ? Math.min(system.progressDone, system.progressTotal)
          : system.progressDone,
      updatedAt: system.updatedAt || new Date().toISOString(),
    }));
  return {
    ...board,
    systems,
    edges: board.edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to)),
    updatedAt: new Date().toISOString(),
  };
}

async function snapshot(
  paseo: PaseoApi,
  config: StoreConfig,
  board: Board,
  revision: string,
): Promise<BoardSnapshot> {
  const inventory = await readInventory(paseo);
  return {
    board,
    revision,
    git: await safeGitState(config),
    workspaces: inventory.workspaces,
    agents: inventory.agents,
    projects: inventory.projects,
  };
}

export async function loadSnapshot(
  paseo: PaseoApi,
  settings: BoardSettings,
): Promise<BoardSnapshot> {
  const config = resolveStoreConfig(settings);
  await ensureRepo(config.repoPath);

  const existing = await readBoardFile(config);
  if (existing) {
    return snapshot(paseo, config, existing.board, existing.revision);
  }

  const inventory = await readInventory(paseo);
  const board = buildDefaultBoard(inventory.workspaces);
  const written = await writeBoardFile(config, board);
  await commitIfNeeded(config, "board: initialize from Paseo workspaces");
  return {
    board,
    revision: written.revision,
    git: await safeGitState(config),
    workspaces: inventory.workspaces,
    agents: inventory.agents,
    projects: inventory.projects,
  };
}

export async function saveSnapshot(
  paseo: PaseoApi,
  settings: BoardSettings,
  input: { board: Board; expectedRevision: string; message?: string },
): Promise<SaveBoardResult> {
  const config = resolveStoreConfig(settings);
  await ensureRepo(config.repoPath);

  const existing = await readBoardFile(config);
  if (!existing) {
    return {
      ok: false,
      error: "Board file does not exist. Refresh the board first.",
      snapshot: await loadSnapshot(paseo, settings),
    };
  }
  if (existing.revision !== input.expectedRevision) {
    return {
      ok: false,
      error: "另一台设备已经更新了画板。已载入最新版本，请重新编辑。",
      snapshot: await snapshot(paseo, config, existing.board, existing.revision),
    };
  }

  const board = normalizeBoard(BoardSchema.parse(input.board));
  const written = await writeBoardFile(config, board);
  await commitIfNeeded(config, cleanMessage(input.message));
  return {
    ok: true,
    error: null,
    snapshot: await snapshot(paseo, config, board, written.revision),
  };
}

export async function importWorkspaces(
  paseo: PaseoApi,
  settings: BoardSettings,
  input: { expectedRevision: string; projectId?: string | null },
): Promise<SaveBoardResult> {
  const config = resolveStoreConfig(settings);
  await ensureRepo(config.repoPath);
  const existing = await readBoardFile(config);
  if (!existing) {
    return {
      ok: true,
      error: null,
      snapshot: await loadSnapshot(paseo, settings),
    };
  }
  if (existing.revision !== input.expectedRevision) {
    return {
      ok: false,
      error: "另一台设备已经更新了画板。已载入最新版本，请重试导入。",
      snapshot: await snapshot(paseo, config, existing.board, existing.revision),
    };
  }

  const inventory = await readInventory(paseo);
  const boundWorkspaceIds = new Set(
    existing.board.systems.flatMap((system) => system.workspaceIds),
  );
  const candidates = inventory.workspaces.filter(
    (workspace) =>
      !boundWorkspaceIds.has(workspace.id) &&
      (!input.projectId || workspace.projectId === input.projectId),
  );
  if (candidates.length === 0) {
    return {
      ok: true,
      error: null,
      snapshot: await snapshot(paseo, config, existing.board, existing.revision),
    };
  }

  const imported = buildDefaultBoard(candidates).systems.map((system, index) => ({
    ...system,
    order: existing.board.systems.length + index,
  }));
  const board = normalizeBoard({
    ...existing.board,
    systems: [...existing.board.systems, ...imported],
  });
  const written = await writeBoardFile(config, board);
  await commitIfNeeded(config, `board: import ${imported.length} workspace(s)`);
  return {
    ok: true,
    error: null,
    snapshot: await snapshot(paseo, config, board, written.revision),
  };
}

export async function readHistory(
  settings: BoardSettings,
  limit: number,
): Promise<GitHistory> {
  const config = resolveStoreConfig(settings);
  await ensureRepo(config.repoPath);
  return {
    git: await safeGitState(config),
    commits: await readCommits(config.repoPath, config.dataPath, limit),
  };
}

export async function restoreBoard(
  paseo: PaseoApi,
  settings: BoardSettings,
  input: { commit: string; expectedRevision: string },
): Promise<SaveBoardResult> {
  const config = resolveStoreConfig(settings);
  await ensureRepo(config.repoPath);
  const existing = await readBoardFile(config);
  if (!existing) {
    return {
      ok: false,
      error: "Board file does not exist. Refresh the board first.",
      snapshot: await loadSnapshot(paseo, settings),
    };
  }
  if (existing.revision !== input.expectedRevision) {
    return {
      ok: false,
      error: "另一台设备已经更新了画板。已载入最新版本，请重新选择要恢复的提交。",
      snapshot: await snapshot(paseo, config, existing.board, existing.revision),
    };
  }

  let restored: Board;
  try {
    const content = await readCommittedFile(config.repoPath, input.commit, config.dataPath);
    restored = normalizeBoard(BoardSchema.parse(JSON.parse(content)));
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof GitError
          ? error.message
          : `无法读取提交 ${input.commit}: ${error instanceof Error ? error.message : String(error)}`,
      snapshot: await snapshot(paseo, config, existing.board, existing.revision),
    };
  }

  const written = await writeBoardFile(config, restored);
  await commitIfNeeded(config, `board: restore ${input.commit.slice(0, 7)}`);
  return {
    ok: true,
    error: null,
    snapshot: await snapshot(paseo, config, restored, written.revision),
  };
}
