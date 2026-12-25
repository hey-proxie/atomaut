/** Test support: what `work-gate-other-scopes-concurrent.test.ts` and `work-gate-other-scopes-concurrent.e2e.test.ts` share. */
import { SHADOW_STATE_DIR_ENV } from "./host/host-config.ts";
import { temporaryDirectoryForFile } from "./lib/tmp-fixture.ts";
import { homeProjectDeclaration } from "./project/project-config.ts";
import { scopesOf } from "./work-gate/vocabulary.ts";

/**
 * The state directory is this file's own, because `readTrunkRed` remembers a missing workflow for a day: a host's markers would change the call count this file checks.
 */
export const STATE = temporaryDirectoryForFile("other-scopes-state-");
export const SHADOW_BEFORE = process.env[SHADOW_STATE_DIR_ENV];

export type Call = { args: string[], repo: string | undefined };
export type Answer = { stdout: string } | { failed: true, stdout: string, stderr: string, status: number | null, code?: string };

export const OTHERS = scopesOf([homeProjectDeclaration()]).filter((scope) => scope.key !== "");
export const OTHER_CODE = OTHERS.filter((scope) => scope.code !== null);
