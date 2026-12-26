/** Test support: what `pr-hold.test.ts` and its end-to-end file both use. */
import { fileURLToPath } from "node:url";

export const PR_HOLD_CLI = fileURLToPath(new URL("../../commands/pulls/pr-hold-cli.ts", import.meta.url));
/** The exit code pr-hold.ts documents for DISPLACED_NOT_HELD. */
export const DISPLACED_NOT_HELD_EXIT = 3;
export const PR = "9001";
