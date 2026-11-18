import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { GitCommit, GitState } from "../../shared/board";

const execFileAsync = promisify(execFile);

export class GitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GitError";
  }
}

async function runGit(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    windowsHide: true,
    maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return stdout.replace(/\r\n/g, "\n").trim();
}

async function tryGit(cwd: string, args: string[]): Promise<string | null> {
  try {
    return await runGit(cwd, args);
  } catch {
    return null;
  }
}

export function normalizeDataPath(input: string): string {
  const normalized = input.replaceAll("\\", "/").replace(/^\/+/, "");
  if (!normalized || path.isAbsolute(normalized) || normalized.split("/").includes("..")) {
    throw new GitError(`Invalid board data path: ${input}`);
  }
  return normalized;
}

export async function ensureRepo(repoPath: string): Promise<void> {
  if (!repoPath.trim()) throw new GitError("Board repository path is not configured");
  await fs.mkdir(repoPath, { recursive: true });
  const dotGit = path.join(repoPath, ".git");
  try {
    await fs.access(dotGit);
  } catch {
    try {
      await runGit(repoPath, ["init", "-b", "main"]);
    } catch {
      await runGit(repoPath, ["init"]);
    }
  }
  const inside = await tryGit(repoPath, ["rev-parse", "--is-inside-work-tree"]);
  if (inside !== "true") {
    throw new GitError(`Not a git repository: ${repoPath}`);
  }
}

function parseCommitLine(line: string): GitCommit | null {
  const parts = line.split("\x1f");
  if (parts.length < 5) return null;
  return {
    hash: parts[0],
    shortHash: parts[1],
    date: parts[2],
    author: parts[3],
    subject: parts[4],
  };
}

export async function readCommits(
  repoPath: string,
  dataPath: string,
  limit: number,
): Promise<GitCommit[]> {
  const output = await tryGit(repoPath, [
    "log",
    `-n${limit}`,
    "--format=%H%x1f%h%x1f%aI%x1f%an%x1f%s",
    "--",
    dataPath,
  ]);
  if (!output) return [];
  return output
    .split("\n")
    .map(parseCommitLine)
    .filter((entry): entry is GitCommit => entry !== null);
}

export async function readGitState(repoPath: string, dataPath: string): Promise<GitState> {
  const branch = await tryGit(repoPath, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const head = await tryGit(repoPath, ["rev-parse", "--short", "HEAD"]);
  const remote = await tryGit(repoPath, ["remote", "get-url", "origin"]);
  const status = await tryGit(repoPath, ["status", "--porcelain", "--", dataPath]);
  const commits = await readCommits(repoPath, dataPath, 1);
  return {
    repoPath,
    dataPath,
    branch: branch && branch !== "HEAD" ? branch : null,
    head,
    dirty: Boolean(status && status.length > 0),
    remote: remote && remote.length > 0 ? remote : null,
    error: null,
    lastCommit: commits[0] ?? null,
  };
}

export async function commitBoard(
  repoPath: string,
  dataPath: string,
  message: string,
  authorName: string,
  authorEmail: string,
): Promise<boolean> {
  await runGit(repoPath, ["add", "--", dataPath]);
  try {
    await runGit(repoPath, ["diff", "--cached", "--quiet", "--", dataPath]);
    return false;
  } catch {
    // Exit code 1 means there are staged changes; commit them.
  }
  await runGit(repoPath, [
    "-c",
    `user.name=${authorName}`,
    "-c",
    `user.email=${authorEmail}`,
    "commit",
    "-m",
    message,
    "--",
    dataPath,
  ]);
  return true;
}

export async function readCommittedFile(
  repoPath: string,
  commit: string,
  dataPath: string,
): Promise<string> {
  if (!/^[0-9a-f]{4,40}$/i.test(commit)) {
    throw new GitError(`Invalid commit: ${commit}`);
  }
  return runGit(repoPath, ["show", `${commit}:${dataPath}`]);
}
