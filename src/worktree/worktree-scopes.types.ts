import type { existsSync, readdirSync } from "node:fs";

import type { worktreeResolution } from "../lib/worktree-resolution.ts";
import type { ReadText } from "./worktree-owner-file.types.ts";

/** One scope's resolution, as `worktreeResolution` classifies it. */
export type Resolution = ReturnType<typeof worktreeResolution>;

/** The filesystem reads `presentScopes` makes, injectable. */
export type ScopeReads = { exists?: typeof existsSync; read?: ReadText; list?: typeof readdirSync; };

/** The `name` field of a `package.json`, as read: any value, since it may not be a string. */
export type PackageName = { name?: unknown; };
