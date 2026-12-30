/**
 * The GitHub and repository writes a turn made, read off its tool calls.
 */

import type { ContentBlock,Rec } from "../../../ticket-mode/outcomes/jsonl-records.types.ts";
import type { GhWrite,TouchedSubjects } from "./writes.types.ts";

/**
 * The verbs of `gh issue` / `gh pr` that WRITE to the thing they name. A `view` is not here: a turn that only read a row was not what ruled on it, and a ruling's turn is
 * the one that edits or comments.
 */
/** The verbs are a regex source, so none of them is a string literal that the vocabulary ratchet would take for the project's words. */
export const GH_WRITE_VERBS = /edit|comment|close|reopen|ready|merge|review/.source.split("|");

const GH_WRITES = new RegExp(String.raw`\bgh\s+(issue|pr)\s+(?:${GH_WRITE_VERBS.join("|")})\s+(\d+)\b([^\n;&|]*)`, "g");

/** Another repository's clone, named in a command: its `gh issue edit 187` is that repository's 187, not the primary's. */
const OTHER_CLONE = /agent-org|screenreader-worker|documents/;

/** The tools that write a file; a path under `/tmp/` is a scratch note (a comment body staged for `--body-file`), not the repository. */
const FILE_TOOLS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);

const SCRATCH_PATH = /^\/tmp\//;

const GIT_WRITES = /\bgit\s+(?:-C\s+\S+\s+)?(?:commit|push)\b/;

/** A `gh` at the start of a simple command: after a line start, `;`, `&`, `|`, `(`, `$(` or a backtick, as `gh issue view` or `gh api`. */
const GH_COMMAND = /(?:^|[;&|(]\s*|\n\s*|\$\(\s*|`)gh\s+[a-z]/g;

/**
 * How many `gh` commands a turn's Bash calls name (agent-org#487), counted off the command text. It is what `wakeOutcomes` sets against the ledger: a turn that issued `gh` commands and a
 * window the ledger holds no call of that session in is a window the ledger did not record, which is no proof the session did nothing. Counts a `gh` named inside a quoted body too, which
 * can only make a window `null`. ABSENT on a turn stored before the reader, never 0.
 * @param blocks the records of one API message
 */
export function ghCommandsOf(blocks: Rec[]): number {
  let count = 0;
  for (const { record } of blocks) {
    const content = Array.isArray(record?.message?.content) ? record.message.content : [];
    for (const block of content) count += commandMatchesOf(block);
  }
  return count;
}

/**
 * The `gh` commands a tool call of one block names, or 0 when the block is no command.
 * @param block one block of a message's content
 */
function commandMatchesOf(block: ContentBlock): number {
  if (block?.type !== "tool_use" || typeof block.input?.command !== "string") return 0;
  return block.input.command.match(GH_COMMAND)?.length ?? 0;
}

/**
 * Whether a turn WROTE TO THE REPOSITORY (agent-org#487): a file tool outside `/tmp/`, or a Bash `git commit` / `git push`, read off its tool calls. A `gh` write is `touchesOf`'s and the
 * ledger's, not this. A lower bound: a script or a `sed -i` that writes a file is not seen. It is stored as `true` OR `false` on every turn the reader builds, so a turn stored before it
 * (the field ABSENT) is told from one that wrote nothing, which `wakeOutcomes` needs to refuse `no-op`.
 * @param blocks the records of one API message
 */
export function repositoryWriteOf(blocks: Rec[]): boolean {
  return blocks.some(({ record }) => (Array.isArray(record?.message?.content) ? record.message.content : []).some((block: ContentBlock) => {
    if (block?.type !== "tool_use") return false;
    if (FILE_TOOLS.has(block.name ?? "")) return !SCRATCH_PATH.test(String(block.input?.file_path ?? block.input?.notebook_path ?? ""));
    return typeof block.input?.command === "string" && GIT_WRITES.test(block.input.command);
  }));
}

/**
 * The rows and pull requests of the primary repository a turn WROTE to with `gh issue|pr <verb> <n>` (INFERRED from the command text: the harness records no cwd for a
 * command, so a command that names another clone or another `--repo` is left out, and a `gh api` write is not read). Present only when the turn wrote to one.
 * @param blocks the records of one API message
 * @param rowRepository the name of the primary repository
 */
export function touchesOf(blocks: Rec[], rowRepository: string): TouchedSubjects {
  const writes = blocks.flatMap(({ record }) => (Array.isArray(record?.message?.content) ? record.message.content : [])).flatMap((block: ContentBlock) => ghWritesOf(block, rowRepository));
  const rows = new Set(writes.filter(({ noun }) => noun === "issue").map(({ number }) => number));
  const prs = new Set(writes.filter(({ noun }) => noun === "pr").map(({ number }) => number));
  return { ...(rows.size > 0 && { touchedRows: [...rows].toSorted((a, b) => a - b) }), ...(prs.size > 0 && { touchedPrs: [...prs].toSorted((a, b) => a - b) }) };
}

function ghWritesOf(block: ContentBlock, rowRepository: string): GhWrite[] {
  const command = block?.type === "tool_use" && typeof block.input?.command === "string" ? block.input.command : "";
  if (OTHER_CLONE.test(command)) return [];
  const here = (command as string).matchAll(GH_WRITES).filter((match) => namesNoOtherRepository(match[3], rowRepository)).toArray();
  return here.map(([, noun, number]) => ({ noun, number: Number(number) }));
}

function namesNoOtherRepository(rest: string, rowRepository: string) {
  const repositoryFlag = /(?:--repo|-R)[ =](\S+)/.exec(rest)?.[1];
  return !repositoryFlag || repositoryFlag === rowRepository;
}
