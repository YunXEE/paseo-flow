// What a release package leaves out of the source: the 开发者 page, its RPCs and the Git update runner.
export const developerFiles = [
  "client/flow-developer.tsx",
  "client/flow-dev-update.ts",
  "server/flow-developer.ts",
  "shared/flow-developer.ts",
];
// The entry modules stay, so the plugin entries load unchanged. In a release they contribute nothing.
export const developerStubs = {
  "client/flow-developer-entry.tsx": "// Release package: the 开发者 page belongs to managed Git installations only.\nexport function contributeDeveloper(_client: unknown) {}\n",
  "server/flow-developer-entry.ts": "// Release package: the development channel belongs to managed Git installations only.\nexport function contributeDeveloper(..._args: unknown[]) {}\n",
};
// An import of a removed module, or one of its RPC names.
export const developerReference = /["'][^"']*\/(?:flow-developer|flow-dev-update)(?:\.tsx?)?["']|flow\.dev-(?:status|latest|update)/;

/** Paths in a package listing that belong to the development channel. Empty for a release package. */
export function developerPaths(paths) {
  return paths.map(path => path.replace(/^package\//, "")).filter(path => developerFiles.includes(path));
}
