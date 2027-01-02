import type { Reading } from "../shell-reading/unread-commands.types.ts";

/** The result of a hook call: exit code 2 refuses the call, and `say` is what Claude Code hands back to the model on stderr. `context` is what an allowed call adds to the model's context. */
export type HookResult = Readonly<{ code: 0 | 2; say: readonly string[]; context?: string }>;

/** A refusal of a Bash command: by `holds` when it has one, and else by its `pattern` ({@link refuses}). */
export type Refusal = Readonly<{ pattern: RegExp; why: string; readsCalls?: true; holds?: (command: string, reading: Reading) => boolean }>;

/** Whether a refusal holds a Bash command: what {@link refuses} gives for one command. */
export type RefusalMatch = (refusal: Refusal) => boolean;
