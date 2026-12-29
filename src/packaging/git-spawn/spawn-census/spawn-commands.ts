/** What command each spawn of a file names: its first argument, followed through the file's own bindings to git, not git or unresolved. */

import type { CommandVerdict, SpawnCommand } from "../spawn-census.types.ts";

const SPAWN_FUNCTIONS = "execFileSync|execFile|execSync|spawnSync|spawn";

/** A spawn call, up to the start of its first argument. */
const SPAWN_CALL = new RegExp(String.raw`\b(?:${SPAWN_FUNCTIONS})\(\s*`, "g");

/** A file can spawn only if it imports `child_process`: a spawn-shaped call in a fixture string in any other file spawns nothing. */
const SPAWN_CAPABILITY = /["'](?:node:)?child_process["']/;

/** A `git` string, or a `GIT`/`GIT_*` name, anywhere in a command expression: `process.env.GIT ?? "git"`, a ternary, a concatenation. */
const NAMES_GIT = /["'`]git["'`]|\bGIT(?:_\w+)?\b/;

/** A name is followed through `const|let|var` at most this many times: `const a = "git"; const b = a; spawnSync(b)` resolves, a longer chain does not. */
const BINDING_HOPS = 2;

/**
 * A bound name's verdict, from its declarations in the same file. "Not git" is proven only when every use of the name is one of those
 * declarations or the command of a spawn: a parameter, a reassignment or a read the file does not show would be a use this cannot see.
 *
 * @param name the bound name being followed
 * @param executable the file's own text, with its comments stripped
 * @param hops how many bindings have been followed so far
 */
function bindingVerdict(name: string, executable: string, hops: number): CommandVerdict {
  if (hops >= BINDING_HOPS) return "unresolved";
  const initializers = initializersOf(name, executable);
  if (initializers.length === 0) return "unresolved";
  const verdicts = initializers.map((initializer) => commandVerdict(initializer, executable, hops + 1));
  if (verdicts.includes("git")) return "git";
  const isOnlyDeclaredAndSpawned = usesOnlyDeclaredAndSpawned(name, executable, initializers.length);
  return isOnlyDeclaredAndSpawned && verdicts.every((verdict) => verdict === "not-git") ? "not-git" : "unresolved";
}

function initializersOf(name: string, executable: string): string[] {
  const escaped = name.replaceAll("$", String.raw`\$`);
  return executable.matchAll(new RegExp(String.raw`(?:const|let|var)\s+${escaped}\s*=(?![=>])([^\n;]*)`, "g"))
    .map((match) => match[1].trim())
    .toArray();
}

function usesOnlyDeclaredAndSpawned(name: string, executable: string, declared: number): boolean {
  const escaped = name.replaceAll("$", String.raw`\$`);
  const uses = executable.match(new RegExp(String.raw`(?<![.\w$])${escaped}(?![\w$])`, "g"))?.length ?? 0;
  const spawnUses = executable.match(new RegExp(String.raw`\b(?:${SPAWN_FUNCTIONS})\(\s*${escaped}(?![\w$])`, "g"))?.length ?? 0;
  return uses === declared + spawnUses;
}

/**
 * Each spawn call in a file that can spawn, with the verdict for its command.
 *
 * @param executable the file's own text, with its comments stripped
 */
export function spawnCommands(executable: string): SpawnCommand[] {
  if (!SPAWN_CAPABILITY.test(executable)) return [];
  return executable.matchAll(SPAWN_CALL).map((match) => {
    const argument = firstArgument(executable, (match.index ?? 0) + match[0].length);
    return { argument, verdict: commandVerdict(argument, executable, 0) };
  }).toArray();
}

/**
 * The text of a call's first argument, from `start` to the comma or closing bracket at depth zero.
 *
 * @param text the file's own text
 * @param start the offset just past the call's opening bracket
 */
function firstArgument(text: string, start: number): string {
  let depth = 0;
  let end = start;
  for (; end < text.length; end++) {
    const char = text[end];
    if (["(", "[", "{"].includes(char)) depth++;
    else if (depth === 0 && isCloser(char)) break;
    else if (isCloser(char)) depth--;
    else if (char === "," && depth === 0) break;
  }
  return text.slice(start, end).trim();
}

function isCloser(char: string): boolean {
  return [")", "]", "}"].includes(char);
}

function commandVerdict(command: string, executable: string, hops: number): CommandVerdict {
  const literal = /^(["'`])([^"'`$]*)\1$/.exec(command);
  if (literal) return literalVerdict(literal[2]);
  if (/^process\.(?:execPath|argv0)$/.test(command)) return "not-git";
  if (NAMES_GIT.test(command)) return "git";
  if (/^[A-Za-z_$][\w$]*$/.test(command)) return bindingVerdict(command, executable, hops);
  return "unresolved";
}

/**
 * A literal names git by its last path segment; an escape can spell git in a way the text does not show, so it is not proven.
 *
 * @param value the text between the quotes of a literal command
 */
function literalVerdict(value: string): CommandVerdict {
  if (value.includes("\\")) return "unresolved";
  return value.split("/").pop() === "git" ? "git" : "not-git";
}
