export type DiffCounts = {
  added: number; deleted: number; binary?: number; commits?: number;
  fileChanges?: { added: number; deleted: number; edited: number };
};
export function compactCount(n: number): string { return n < 1000 ? String(n) : `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`; }
