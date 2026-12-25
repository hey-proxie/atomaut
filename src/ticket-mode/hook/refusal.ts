/**
 * The shapes every hook check shares: the verdict a hook call returns, the refusal a Bash command is matched against, and the first line of an error.
 */
import { canRun, readCommand } from "../shell-reading/unread-commands.ts";
import type { Reading } from "../shell-reading/unread-commands.types.ts";

/** The result of a hook call: exit code 2 refuses the call, and `say` is what Claude Code hands back to the model on stderr. */
export type HookResult = Readonly<{ code: 0 | 2; say: readonly string[] }>;

export const ALLOW: HookResult = { code: 0, say: [] };
export const refuse = (reason: string): HookResult => ({ code: 2, say: [`ticket-mode: ${reason}`] });

/** A refusal of a Bash command: by `holds` when it has one, and else by its `pattern` ({@link refuses}). */
export type Refusal = Readonly<{ pattern: RegExp; why: string; readsCalls?: true; holds?: (command: string, reading: Reading) => boolean }>;

/** Whether a refusal holds `command`: by its own `holds` when it has one. Else its pattern is matched against each call the command runs when it says it reads calls (and the whole text when the reader is not sure of them), and against the whole text otherwise. */
export function refuses(command: string): (refusal: Refusal) => boolean {
  const reading = readCommand(command);
  return ({ pattern, readsCalls, holds }) => {
    if (holds !== undefined) return holds(command, reading);
    return readsCalls ? canRun(command, reading, { call: (call) => pattern.test(call), text: pattern }) : pattern.test(command);
  };
}

export const firstLine = (err: unknown): string => String((err as Error)?.message ?? err).split("\n")[0];

export function errLine(err: unknown): string {
  return String((err as Error)?.message ?? err).split("\n")[0];
}
