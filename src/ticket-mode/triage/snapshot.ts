// @ts-check
/**
 * What a triage run's sessions read (HEY-675): a temporary folder with the notes as data files and each repository's code at one commit, without its data folders and without any link that leads out. The git calls
 * never hold the board's thread.
 */
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { attemptAsync } from "../../lib/attempt.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { batchFile } from "./batch-file.ts";
import { titleOf } from "./notes.ts";
import type { LaidOut, LayOutAsk, Repository } from "./triage.types.ts";

const run = promisify(execFile);
const BIG_BUFFER = 64 * 1024 * 1024;
/** The data folders no judge needs. */
const LEFT_OUT = [":(exclude,glob)**/results/**", ":(exclude,glob)**/captures/**", ":(exclude,glob)**/*.har"];

const git = (clone: string, commandArguments: readonly string[]) => run("git", ["-C", clone, ...commandArguments], { env: sandboxGitEnvironment(), maxBuffer: BIG_BUFFER });

/** The text of `path` in `clone` at `commit`, or null when that commit has no such file. */
export async function fileAt({ clone, commit }: Repository, path: string): Promise<string | null> {
  const shown = await attemptAsync(() => git(clone, ["cat-file", "blob", `${commit}:${path}`]));
  return shown.ok ? shown.value.stdout : null;
}

/** The name of the folder under `code/` that holds the repository `slug`. */
export const codeFolderOf = (slug: string): string => slug.split("/").at(-1) ?? slug;

/**
 * A new folder with what the sessions read.
 * @param ask the notes in their batches, the repositories, and the lists of merged pull requests and open tickets
 */
export async function layOut(ask: LayOutAsk): Promise<LaidOut> {
  const folder = await mkdtemp(join(tmpdir(), "triage-"));
  const laid = { folder, remove: () => rm(folder, { recursive: true, force: true }) };
  await filledOrRemoved(laid, ask);
  return laid;
}

/** Fills `folder` with what `ask` names, and calls `remove` when that fails. */
async function filledOrRemoved({ folder, remove }: LaidOut, ask: LayOutAsk): Promise<void> {
  try {
    await fill(folder, ask);
  } catch (error) {
    await remove();
    throw error;
  }
}

async function fill(folder: string, { batches, repositories, merged, openTickets }: LayOutAsk): Promise<void> {
  const titles = batches.flat().map((note) => ({ id: note.id, title: titleOf(note) }));
  const lists: readonly (readonly [string, unknown])[] = [["titles.json", titles], ["merged.json", merged], ["open-tickets.json", openTickets]];
  const files = [...lists, ...batches.map((batch, at) => [batchFile(at), batch] as const)];
  await Promise.all(files.map(([name, content]) => writeFile(join(folder, name), JSON.stringify(content, null, 1))));
  refuseShared(repositories);
  for (const repository of repositories) await layOutCode(folder, repository);
}

/** REFUSES two of `repositories` that would be laid out in one folder, where a judge would read one's code as the other's. */
function refuseShared(repositories: readonly Repository[]): void {
  const names = repositories.map(({ slug }) => codeFolderOf(slug));
  const shared = names.find((name, at) => names.indexOf(name) !== at);
  if (shared !== undefined) throw new Error(`two repositories are named ${shared}`);
}

/** Lays the repository `slug`, as `clone` holds it at `commit`, out under `folder`. */
async function layOutCode(folder: string, { slug, clone, commit }: Repository): Promise<void> {
  const into = join(folder, "code", codeFolderOf(slug));
  const archive = `${into}.tar`;
  await mkdir(into, { recursive: true });
  await git(clone, ["archive", "--format=tar", `--output=${archive}`, commit, "--", ".", ...LEFT_OUT]);
  await run("tar", ["-xf", archive, "-C", into]);
  await rm(archive);
  const entries = await readdir(into, { recursive: true, withFileTypes: true });
  await Promise.all(entries.filter((entry) => entry.isSymbolicLink()).map((link) => rm(join(link.parentPath, link.name), { force: true })));
}
