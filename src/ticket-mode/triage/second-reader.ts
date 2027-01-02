// @ts-check
/**
 * The second look of a triage run (HEY-675): a model of another family, `codex`, reads a verdict that would close a note. IT READS THE RUN'S FOLDER AND NOTHING ELSE OF THIS MACHINE: the note it is shown is untrusted text,
 * and codex's `read-only` sandbox limits writes only, so it runs under a permission profile that grants the folder, codex's own program and the system's, with no network, without the user's config or rules, and
 * with a bare environment. The first read of a run is preceded by the same sandbox told to read a file outside, without a model, and a reader whose sandbox gets out is not asked.
 */
import { execFile } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { promisify } from "node:util";

import { attemptAsync } from "../../lib/attempt.ts";
import { REVIEWER_MODEL } from "../../review/review-eval/reviewer-model.ts";
import { codexTokensOf } from "../../run-eval/codex-reviewer.ts";
import type { CodexRead, FolderWork } from "./second-reader.types.ts";
import type { ReaderReply, Seams } from "./triage.types.ts";

const run = promisify(execFile);
const READ_MS = 1_200_000;
const PROBE_MS = 30_000;
const BIG_BUFFER = 64 * 1024 * 1024;

/** A second reader that probes its sandbox once, in the first folder it is asked to read. */
export function confinedReader(): Seams["secondRead"] {
  let kept: Promise<boolean> | undefined;
  return async (prompt, folder) => {
    const program = await programFolder();
    kept ??= isKeptIn(folder, program);
    if (!(await kept)) throw new Error("the second reader is not kept inside its folder, so it is not asked");
    return ask({ folder, prompt, program });
  };
}

/** Whether the sandbox of `program`, started in `folder`, reads a file of it and not one outside. */
async function isKeptIn(folder: string, program: string): Promise<boolean> {
  const read = (path: string) => attemptAsync(() => run("codex", ["sandbox", ...confinement(program), "--", "cat", path], { cwd: folder, timeout: PROBE_MS }));
  return inTemporaryFolder("triage-probe-", async (outside) => {
    await writeFile(join(outside, "marker.txt"), "outside");
    const [inside, marker] = [await read("titles.json"), await read(join(outside, "marker.txt"))];
    return inside.ok && !marker.ok;
  });
}

/** What `work` answers about a new folder whose name starts with `prefix`, which is removed however it ends. */
async function inTemporaryFolder<Answer>(prefix: string, work: FolderWork<Answer>): Promise<Answer> {
  const folder = await mkdtemp(join(tmpdir(), prefix));
  try {
    return await work(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** The settings that keep codex, and every command it runs, to its working folder and its own `program`. PURE. */
export function confinement(program: string): string[] {
  const filesystem = `{":minimal"="read", ${JSON.stringify(program)}="read", ":workspace_roots"={"."="read"}}`;
  const settings = ['default_permissions="triage"', `permissions.triage.filesystem=${filesystem}`, 'approval_policy="never"', 'shell_environment_policy.inherit="core"', 'model_reasoning_effort="high"'];
  return settings.flatMap((setting) => ["-c", setting]);
}

/** The folder of the installed `codex` package, which its sandbox must be able to read to start it. */
async function programFolder(): Promise<string> {
  const directories = (process.env.PATH ?? "").split(delimiter);
  for (const directory of directories) {
    const found = await attemptAsync(() => realpath(join(directory, "codex")));
    if (found.ok) return dirname(dirname(found.value));
  }
  throw new Error("codex is not on the PATH");
}

const ask = (read: Omit<CodexRead, "last">): Promise<ReaderReply> =>
  inTemporaryFolder("triage-reply-", async (replies) => {
    const last = join(replies, "last.md");
    const running = run("codex", readerArguments({ ...read, last }), { timeout: READ_MS, maxBuffer: BIG_BUFFER });
    running.child.stdin?.end();
    const { stdout } = await running;
    return { text: await readFile(last, "utf8"), tokens: codexTokensOf(stdout) };
  });

/**
 * The arguments of one confined read in `folder`, whose answer goes to `last`. PURE.
 * @param ask the read
 * @param ask.folder the run's folder
 * @param ask.prompt what the reader is asked
 * @param ask.last the file the answer goes to
 * @param ask.program codex's own folder
 */
export function readerArguments({ folder, prompt, last, program }: CodexRead): string[] {
  return ["exec", "--ignore-user-config", "--ignore-rules", "--strict-config", "--model", REVIEWER_MODEL, ...confinement(program), "--skip-git-repo-check", "--ephemeral", "--json", "--cd", folder, "--output-last-message", last, prompt];
}
