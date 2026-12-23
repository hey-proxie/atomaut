/**
 * The path stays because the product resolves it to recognise a guard that imports the marker from here.
 * The names are listed, not `export *`: a test reads this file's exports without resolving imports, and a star re-export reads as none.
 * The org side of the guards (discovery, and a run in a pull request's merge checkout) lives in `tree-wide-guard-org-side.ts`, because that file loads with no `node_modules` and this one does not.
 */
export { _lsFilesSpawnCountForTests, _typescriptLoadedForTests, declareTreeWideGuard, walkTree } from "@hey-proxie/toolchain/lib/tree-wide-guard";
export type { WalkedFile } from "@hey-proxie/toolchain/lib/tree-wide-guard";
