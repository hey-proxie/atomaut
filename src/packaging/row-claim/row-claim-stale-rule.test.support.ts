/** The fixtures the tests of `row-claim-stale-rule.test.ts` share with the tests moved out of it. */

import { existsSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const TOOL_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

/** This checkout's work tree, found by its `.git` so that no `git` is started: the tool's own root, or two above it in a `packages/agent-org` layout. */
export const REPO = [TOOL_ROOT, resolve(TOOL_ROOT, "../..")].find((directory) => existsSync(join(directory, ".git"))) as string;

export const at = (path: string) => [...relative(REPO, TOOL_ROOT).split(sep), path].filter(Boolean).join("/");
