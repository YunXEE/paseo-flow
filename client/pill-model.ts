/** A sidebar row's changes: Paseo's own line counts and, with 「Git LFS 支持」 on, the LFS files changed. */
export type DiffCounts = { added: number; deleted: number; lfs?: number };
/** The bold violet of 「B: N」 in the sidebar: hsl(270,65%,29%) on light themes and hsl(270,65%,74%) on dark ones. */
export const lfsViolet = (dim: boolean) => dim ? "#bd92e8" : "#4a1a7a";
export function compactCount(n: number): string { return n < 1000 ? String(n) : `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`; }
