/**
 * What a reviewer's start needs for its wide-search hook (HEY-482): the host's guarded folders, and on Codex the trust for that one hook. Codex runs no hook it does not trust, and
 * `--dangerously-bypass-hook-trust` would also run the hooks the reviewed pull request ships, so the hook's key and hash are asked of `codex app-server` and given for the one session.
 *
 * @module
 */
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { execFile, spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

import { firstLine } from "../../../agents/herdr-agents.ts";
import { codexReview } from "../../../run-eval/codex-reviewer.ts";
import type { ReviewAsk } from "../../../run-eval/codex-reviewer.types.ts";
import { readTicketSettings } from "../../settings/host-file-reading.ts";
import { searchRootsOf } from "../../wide-search/search-roots.ts";
import type { SearchRoots } from "../../wide-search/wide-search.types.ts";
import { codexHookCommand, codexHookConfig, reviewerRoots } from "./search-hook.ts";
import type { CodexTrustSeams, HooksListReply, ListedHook, LocalReviewSeams, Making, ReviewerSearchHook, Saying, SearchHookFor, SearchHookSeams, Send } from "./search-hook.types.ts";

const ANSWER_MS = 30_000;
const runAsync = promisify(execFile);

/** The flags already made, by Codex's version and the hook's text, so that one hash is asked once. */
const madeFlags = new Map<string, readonly string[]>();

const hostRoots = (): SearchRoots => searchRootsOf(readTicketSettings(process.env));
const logged = (line: string): void => { console.error(line); };

/**
 * The hook of each reviewer the board starts. A host file or a trust that cannot be read starts the reviewer without the hook and logs an error: a missed refusal costs minutes of disk, and no
 * reviewer stops every merge.
 * @param seams what it runs through
 * @param seams.roots reads the host's guarded folders
 * @param seams.arguments makes Codex's flags
 * @param seams.log writes the board's log
 */
export function hostSearchHook({ roots = hostRoots, arguments: codexArguments = codexHookArguments, log = logged }: SearchHookSeams = {}): SearchHookFor {
  return async ({ engine, checkout, session }) => {
    const made = async (): Promise<ReviewerSearchHook> => {
      const guarded = reviewerRoots(roots(), checkout);
      return engine === "claude" ? { claude: guarded } : { codex: await codexArguments(guarded) };
    };
    return orWithout(made, {}, (error) => { log(`reviewer ${session} starts with no refusal of a wide search: ${firstLine(error)} level=error`); });
  };
}

/** What `made` gives, or `without` when it throws, the error handed to `say`. */
async function orWithout<T>(made: Making<T>, without: T, say: Saying): Promise<T> {
  try {
    return await made();
  } catch (error) {
    say(error);
    return without;
  }
}

/**
 * A Codex review of `ask` under the refusal of a wide search, guarding the folders of the host `settings` describe: what `ticket:review-local` runs. Its checkout is the worker's own worktree, whose
 * folder is the ticket's and stays open to it. A hook Codex will not trust leaves the review without it, and says so.
 * @param ask the reviewer's prompt, tree, model and effort
 * @param settings the host's clones, worktree root and state directory
 * @param seams what it runs through
 * @param seams.review runs the review
 * @param seams.arguments makes Codex's flags
 * @param seams.log says why the hook is missing
 */
export async function guardedCodexReview(ask: ReviewAsk, settings: Parameters<typeof searchRootsOf>[0],
  { review = codexReview, arguments: codexArguments = codexHookArguments, log = logged }: LocalReviewSeams = {}): Promise<string> {
  const flags = await orWithout(() => codexArguments(searchRootsOf(settings)), [], (error) => { log(`ticket:review-local: reviewing with no refusal of a wide search: ${firstLine(error)}`); });
  return review(ask, flags);
}

/**
 * The flags that give one Codex session the hook guarding `roots`, trusted. THROWS when Codex cannot say the hook's key and hash.
 * @param roots the guarded folders
 * @param seams what it runs through
 * @param seams.version reads Codex's version
 * @param seams.list asks Codex which hooks a session given a config has
 * @param seams.answerMs how long `codex app-server` may take to list them
 */
export async function codexHookArguments(roots: SearchRoots, { version = codexVersion, answerMs = ANSWER_MS, list = (config) => listedHooks(config, answerMs) }: CodexTrustSeams = {}): Promise<readonly string[]> {
  const command = codexHookCommand(roots);
  const config = codexHookConfig(command);
  const versionAndHook = `${await version()}\n${config}`;
  const flags = madeFlags.get(versionAndHook) ?? ["-c", config, ...trustFlags(await list(config), command)];
  madeFlags.set(versionAndHook, flags);
  return flags;
}

async function codexVersion(): Promise<string> {
  const { stdout } = await runAsync("codex", ["--version"], { timeout: ANSWER_MS, killSignal: "SIGKILL" });
  return stdout.trim();
}

/** The flags that trust the hook of the session's flags which runs `command`, as `hooks` lists it; THROWS when it lists none with a key and a hash. */
function trustFlags(hooks: readonly ListedHook[], command: string): string[] {
  const hook = hooks.find((each) => each.source === "sessionFlags" && each.command === command);
  if (typeof hook?.key !== "string" || typeof hook.currentHash !== "string") throw new TypeError("codex app-server listed no such hook with a key and a hash");
  return ["-c", `hooks.state={${JSON.stringify(hook.key)}={trusted_hash=${JSON.stringify(hook.currentHash)}}}`];
}

/** The hooks `codex app-server` lists for a session given `config`, within `answerMs`. It runs outside every checkout, so no project's own config is read. */
async function listedHooks(config: string, answerMs: number): Promise<readonly ListedHook[]> {
  return answeredThenEnded(appServer(config), answerMs);
}

/**
 * `codex app-server` started for a session given `config`, its own errors drained. A spawn that fails for want of file descriptors gives a child with no streams and says so a tick later, so
 * the `error` listener is there before anything can throw: an `error` with none ends the board.
 */
function appServer(config: string): ChildProcessWithoutNullStreams {
  const server = spawn("codex", ["app-server", "-c", config], { cwd: tmpdir() });
  server.on("error", () => {});
  server.stderr?.resume();
  server.stdin?.on("error", () => {});
  return server;
}

/** What `server` lists within `answerMs`, or why it does not; it is killed either way. The wait has a timer of its own, since a child of `server` can hold its output open after it is killed. */
async function answeredThenEnded(server: ChildProcessWithoutNullStreams, answerMs: number): Promise<readonly ListedHook[]> {
  const ended = new AbortController();
  try {
    return await Promise.race([hooksOf(server), failureOf(server), overdue(answerMs, ended.signal)]);
  } finally {
    ended.abort();
    killed(server);
  }
}

/** Kills `server` and stops reading it. */
function killed(server: ChildProcessWithoutNullStreams): void {
  server.kill("SIGKILL");
  server.stdout?.destroy();
}

const failureOf = (server: ChildProcessWithoutNullStreams): Promise<never> => new Promise((_resolve, reject) => { server.once("error", reject); });

/** Rejects after `answerMs`; the abort of `signal` ends the wait. */
async function overdue(answerMs: number, signal: AbortSignal): Promise<never> {
  await delay(answerMs, undefined, { signal });
  throw new Error(`codex app-server did not list its hooks within ${answerMs} ms`);
}

/** The `hooks/list` conversation with `server`: the handshake, the question and its answer. */
async function hooksOf(server: ChildProcessWithoutNullStreams): Promise<readonly ListedHook[]> {
  const send: Send = (message) => { server.stdin.write(`${JSON.stringify(message)}\n`); };
  send({ id: 1, method: "initialize", params: { clientInfo: { name: "atomaut", version: "1" } } });
  const lines = createInterface({ input: server.stdout });
  for await (const line of lines) {
    const listed = hooksIn(JSON.parse(line) as HooksListReply, send);
    if (listed !== undefined) return listed;
  }
  throw new Error("codex app-server ended before it listed its hooks");
}

/** The hooks a `reply` of the conversation lists, or undefined: the handshake's reply is answered with the question by `send`. */
function hooksIn(reply: HooksListReply, send: Send): readonly ListedHook[] | undefined {
  const { id, error, result } = reply;
  if (error !== undefined) throw new Error(`codex app-server answered ${JSON.stringify(error)}`);
  if (id === 1) {
    send({ method: "initialized" });
    send({ id: 2, method: "hooks/list", params: {} });
  }
  return id === 2 ? (result?.data ?? []).flatMap(({ hooks = [] }) => hooks) : undefined;
}
