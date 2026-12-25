/**
 * The shapes every hook check shares: the verdict a hook call returns, the refusal a Bash command is matched against, and the first line of an error.
 */
import { readCommand, canRun } from "../shell-reading/unread-commands.ts";
import type { HookResult, RefusalMatch } from "./refusal.types.ts";

export const ALLOW: HookResult = { code: 0, say: [] };
export const refuse = (reason: string): HookResult => ({ code: 2, say: [`ticket-mode: ${reason}`] });

/** Whether a refusal holds `command`: by its own `holds` when it has one. Else its pattern is matched against each call the command runs when it says it reads calls (and the whole text when the reader is not sure of them), and against the whole text otherwise. */
export function refuses(command: string): RefusalMatch {
  const reading = readCommand(command);
  return ({ pattern, readsCalls, holds }) => {
    if (holds !== undefined) return holds(command, reading);
    return readsCalls ? canRun(command, reading, { call: (call) => pattern.test(call), text: pattern }) : pattern.test(command);
  };
}

export const firstLine = (error: unknown): string => String((error as Error)?.message ?? error).split("\n", 1)[0];

export function errorLine(error: unknown): string {
  return String((error as Error)?.message ?? error).split("\n", 1)[0];
}
