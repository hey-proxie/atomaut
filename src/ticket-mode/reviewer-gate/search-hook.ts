/**
 * What a pull request reviewer is refused before a tool call, since it runs under no ticket hook: a wide search (HEY-482) and the project's whole check (HEY-559). Here are the command each engine runs, and how each is given it. It imports the rules and
 * nothing of the plugin registry, because `ticket:search-hook` loads it for every tool call.
 *
 * @module
 */
import { dirname, join } from "node:path";

import { TOOL_ROOT } from "../../install/paths.ts";
import { toolEntryOf } from "../../install/tool-copy/tool-versions.ts";
import { SEARCH_TOOLS, wideSearchRefusal } from "../wide-search/wide-search.ts";
import type { SearchRoots } from "../wide-search/wide-search.types.ts";
import type { ClaudeHooks, HookAnswer, HookPayload } from "./search-hook.types.ts";
import { wholeCheckRefusal } from "./whole-check.ts";

/** Through `current` on an installed tool: a session runs this at each tool call, and nothing holds the version folder of the process that started it (HEY-597). */
const TOOL_ENTRY = join(toolEntryOf(TOOL_ROOT), "src", "bin.ts");
const HOOK_SECONDS = 30;

/** The guarded folders of a reviewer in `checkout`: the host's `roots`, and the folder that holds the review checkouts. */
export function reviewerRoots(roots: SearchRoots, checkout: string): SearchRoots {
  const checkouts = dirname(checkout);
  return { ...roots, guarded: [...roots.guarded, checkouts], siblings: [...roots.siblings, checkouts] };
}

/** The arguments node runs the hook with, guarding `roots`. */
const hookWords = (roots: SearchRoots): string[] => [TOOL_ENTRY, "ticket:search-hook", JSON.stringify(roots)];

/** The `hooks` a Claude reviewer's settings hold to guard `roots`. */
export const claudeSearchHooks = (roots: SearchRoots): ClaudeHooks => ({
  PreToolUse: [{ matcher: [...SEARCH_TOOLS].join("|"), hooks: [{ type: "command", command: process.execPath, args: hookWords(roots), timeout: HOOK_SECONDS }] }],
});

const shellQuoted = (word: string): string => `'${word.replaceAll("'", String.raw`'\''`)}'`;

/** The command line Codex runs the hook with, guarding `roots`: it takes one string, which a shell reads. */
export const codexHookCommand = (roots: SearchRoots): string => [process.execPath, ...hookWords(roots)].map((word) => shellQuoted(word)).join(" ");

/** The `-c` value that gives one Codex session the hook that runs `command`. Its one tool that searches is Bash. */
export const codexHookConfig = (command: string): string =>
  `hooks.PreToolUse=[{matcher="^Bash$",hooks=[{type="command",command=${JSON.stringify(command)},timeout=${HOOK_SECONDS}}]}]`;

/**
 * What the hook answers the PreToolUse payload `payloadText`, guarding the folders `rootsText` holds: exit 2 with the refusal, else 0. What cannot be read is allowed, and said.
 * @param rootsText the guarded folders, as JSON
 * @param payloadText the payload the engine writes to the hook's standard input
 */
export function searchHookAnswer(rootsText: string | undefined, payloadText: string): HookAnswer {
  try {
    return judged(rootsText, payloadText);
  } catch (error) {
    return { code: 0, error: `ticket:search-hook: could not judge the call, so it is allowed: ${String(error)}` };
  }
}

/** {@link searchHookAnswer} of `rootsText` and `payloadText`, which THROWS on what cannot be read. */
function judged(rootsText: string | undefined, payloadText: string): HookAnswer {
  const roots = JSON.parse(rootsText ?? "") as SearchRoots;
  const { tool_name: tool, tool_input: input = {}, cwd } = JSON.parse(payloadText) as HookPayload;
  const why = wideSearchRefusal({ tool: String(tool), input, cwd }, { roots }) ?? (tool === "Bash" ? wholeCheckRefusal(String(input.command ?? "")) : undefined);
  return why === undefined ? { code: 0, error: "" } : { code: 2, error: why };
}
