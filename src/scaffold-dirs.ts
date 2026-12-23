/**
 * This file imports nothing: the board is sent to the browser as one script, which `ui-server.ts` joins to this file with the relative imports dropped, so the names must be plain declarations.
 */

export const ACCEPTANCE_SCAFFOLD = ".acceptance/";
export const CHANGESET_SCAFFOLD = ".changeset/";

/** The two scaffolding directories, each a directory prefix: no two tickets write the same file in them. */
export const SCAFFOLD_DIRS: readonly string[] = [ACCEPTANCE_SCAFFOLD, CHANGESET_SCAFFOLD];
