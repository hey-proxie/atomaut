// @ts-check
/**
 * The folders search tools skip (HEY-159): one run's `ugrep -rli` over every clone and ticket worktree read gigabytes of captured pages under `results/` for four minutes and held every other start. The board owns a block of
 * ignore patterns in `.ignore` and `.rgignore` and writes it where one block covers every repository: the worktree root, and the folder that holds each clone. `rg` and Claude Code's Grep read these files from the folders ABOVE
 * the one they search, so no file goes into a repository (it would be an untracked file in the person's checkout). `ugrep` reads neither file: a search with it is held by the brief's rule, the weights and the pressure watch.
 *
 * The patterns are anchored to a repository's top folder, so a `results/` folder deeper in a source tree is still searched. The person's own lines in either file are kept.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { attempt, messageOf } from "../../lib/attempt.ts";
import type { TicketSettings } from "../settings/settings.ts";

export const BLOCK_BEGIN = "# atomaut: begin (HEY-159)";
export const BLOCK_END = "# atomaut: end";

/** The files a search tool reads. */
export const IGNORE_FILES: readonly string[] = [".ignore", ".rgignore"];

/** The patterns under the worktree root (`<root>/<ticket>/<repository>/results/`) and under a clones' parent (`<parent>/<clone>/results/`). A `*.har` is a capture wherever it is. */
const WORKTREE_PATTERNS: readonly string[] = ["/*/*/results/", "/*/*/captures/", "*.har"];
const CLONE_PATTERNS: readonly string[] = ["/*/results/", "/*/captures/", "*.har"];

/**
 * Write the board's block into `.ignore` and `.rgignore` of each folder of {@link ignoreFolders}. A file whose block is already right is not written again, and one that cannot be written is one line in the log: it never throws,
 * so it never stops the instance's start. Returns the files written.
 *
 * @param settings the worktree root and the clones
 * @param seams what is read and written, and where a failure is said
 */
export function writeSearchIgnores(settings: Pick<TicketSettings, "worktreeRoot" | "clones">, seams: IgnoreSeams): readonly string[] {
  const jobs = [...ignoreFolders(settings)].flatMap(([folder, patterns]) => IGNORE_FILES.map((name) => ({ path: join(folder, name), patterns })));
  return jobs.filter((job) => keptOrSaid(job, seams)).map(({ path }) => path);
}

/**
 * Make the block of `job` the one in its file, and say so in the log when that cannot be done. Returns whether the file was written.
 *
 * @param job the file and the patterns its block holds
 * @param seams what is read and written, and where a failure is said
 */
function keptOrSaid(job: Readonly<{ path: string; patterns: readonly string[] }>, seams: IgnoreSeams): boolean {
  const done = attempt(() => keepBlock(job, seams));
  if (!done.ok) seams.log(`search ignore: ${job.path} cannot be written: ${messageOf(done.error).split("\n")[0]}`);
  return done.ok && done.value;
}

/**
 * Make the block of a job the one in its file. THROWS when it cannot be read or written. Returns whether the file was written.
 *
 * @param job the file and the patterns its block holds
 * @param job.path the file
 * @param job.patterns the patterns the block holds
 * @param seams what is read and written
 */
function keepBlock({ path, patterns }: Readonly<{ path: string; patterns: readonly string[] }>, seams: IgnoreSeams): boolean {
  const before = seams.read(path) ?? "";
  const after = withBlock(before, patterns);
  if (after === before) return false;
  seams.write(path, after);
  return true;
}

/**
 * The folders to write and the patterns each takes, from `settings`: the worktree root, and each distinct parent folder of a clone. PURE.
 *
 * @param settings the worktree root and the clones
 */
export function ignoreFolders(settings: Pick<TicketSettings, "worktreeRoot" | "clones">): ReadonlyMap<string, readonly string[]> {
  const folders = new Map<string, readonly string[]>();
  for (const clone of Object.values(settings.clones)) folders.set(dirname(clone), CLONE_PATTERNS);
  folders.set(settings.worktreeRoot, WORKTREE_PATTERNS);
  return folders;
}

/**
 * `text` with its board block replaced by the one of `patterns`, or appended when it has none. The lines outside the block are kept as they are. PURE.
 *
 * @param text what the file holds
 * @param patterns the patterns the block is to hold
 */
export function withBlock(text: string, patterns: readonly string[]): string {
  const block = [BLOCK_BEGIN, ...patterns, BLOCK_END].join("\n");
  const start = text.indexOf(BLOCK_BEGIN);
  const end = start === -1 ? -1 : text.indexOf(BLOCK_END, start);
  if (start !== -1 && end !== -1) return `${text.slice(0, start)}${block}${text.slice(end + BLOCK_END.length)}`;
  if (text === "") return `${block}\n`;
  return `${text}${text.endsWith("\n") ? "" : "\n"}${block}\n`;
}

/** What {@link writeSearchIgnores} reads and writes, and where it says what it could not do. */
export type IgnoreSeams = Readonly<{ read: (path: string) => string | null; write: (path: string, text: string) => void; log: (line: string) => void }>;

/**
 * The seams of this machine.
 *
 * @param log where a file that cannot be written is said
 */
export const liveIgnoreSeams = (log: (line: string) => void): IgnoreSeams => ({
  read: (path) => (existsSync(path) ? readFileSync(path, "utf8") : null),
  write: (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); },
  log,
});
