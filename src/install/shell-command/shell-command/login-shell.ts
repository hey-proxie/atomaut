/** The person's login shell, run: what it says `atomaut` is, and whether it accepts a start-up file. */
import { spawnSync } from "node:child_process";

import type { Environment } from "../../paths.types.ts";
import type { Said } from "../shell-command.types.ts";

export const SHELL_TIMEOUT_MS = 10_000;

/**
 * Whether the shell accepts `file` as a script (`<shell> -n`): the check a fix makes of a start-up file it has edited. With no shell named there is nothing to ask, and a shell that cannot be run accepts nothing.
 * @param shell the shell to ask, such as `/bin/zsh`; empty means there is nothing to ask
 * @param file the start-up file the shell is asked to check
 */
export function isSyntaxOk(shell: string, file: string): boolean {
  if (shell === "") return true;
  const result = spawnSync(shell, ["-n", file], { timeout: SHELL_TIMEOUT_MS, stdio: "ignore" });
  return result.error === undefined && result.status === 0;
}

/**
 * Runs the person's shell the way a terminal does, with no terminal: login and interactive start-up files are read, stdin is closed, and the answer is waited for ten seconds.
 * @param shell the shell to run, such as `/bin/zsh`
 * @param environment the environment the shell runs in
 */
export function typeInShell(shell: string, environment: Environment): string | null {
  const result = spawnSync(shell, ["-lic", "type atomaut"], { encoding: "utf8", timeout: SHELL_TIMEOUT_MS, env: { ...environment, TERM: "dumb" }, stdio: ["ignore", "pipe", "ignore"] });
  return result.error !== undefined || result.stdout === "" ? null : result.stdout;
}

const unquote = (text: string): string => text.trim().replace(/^[`'"]/, "").replace(/['"]$/, "");

/**
 * The `atomaut is ...` line of `type`'s text, bash's wording and zsh's. Null when there is none (and `absent` when the shell says it found nothing).
 * @param text the output of `type atomaut` in the shell
 */
export function parseSaid(text: string): Said | "absent" | null {
  const lines = text.split("\n").map((line) => line.replace(/\r$/, ""));
  const at = lines.findLastIndex((line) => line.startsWith("atomaut is "));
  if (at === -1) return /not found/.test(text) ? "absent" : null;
  const rest = lines[at].slice("atomaut is ".length);
  const alias = /^(?:an alias for|aliased to) (.*)$/.exec(rest);
  if (alias !== null) return { kind: "alias", command: unquote(alias[1]) };
  const function_ = /^a (?:shell )?function(?: from (.+))?$/.exec(rest);
  if (function_ !== null) return { kind: "function", body: lines.slice(at + 1).join("\n"), from: function_[1] ?? null };
  const file = /^hashed \((.+)\)$/.exec(rest) ?? /^(\/.*)$/.exec(rest);
  return file === null ? null : { kind: "file", path: file[1] };
}
