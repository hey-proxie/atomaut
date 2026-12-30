/** What the release tests share (HEY-595): a queue with a run idle on outside work and a queued one behind it, and a pool context over it. */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { enqueue, type Entry, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { resumeQueue } from "../queue/queue-transitions.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import type { Wait } from "../wait-on/index.types.ts";
import type { Git } from "../worktree-ready/index.types.ts";
import type { Blobs } from "./release-fixture.test.support.types.ts";

export const REPO = "a11ign";
export const FILE = `${REPO}:src/own-nvda/session.ts`;
export const url = (number: number) => `https://github.com/a11ign/a11ign/pull/${number}`;
export const START = 1_000_000;

const ticket = (key: string) => ({ key, title: key, description: "", url: "", branch: `admin/${key.toLowerCase()}`, status: "Backlog", statusOrder: 0, team: "A11", project: null, priority: 0 }) as Ticket;

/** The working note of a run idle since just now on `waits`. */
export const waitingOn = (waits: readonly Wait[]): Partial<Entry> => ({ working: { reason: "captures", at: START - 100, idleSince: START - 50, waiting: true, waits } });

/** A run idle on a fleet job, which merged a pull request of its step, with the fields of `patch` over it. */
export const idle = (patch: Partial<Entry> = {}): Partial<Entry> => ({
  phase: "running", paths: [FILE], opened: [{ repo: REPO, url: url(283) }], pullStates: { [url(283)]: "merged" },
  ...waitingOn([{ kind: "fleetJob", id: "fj-1" }]), ...patch,
});

/** A queue of the two runs `holder` and a queued `A11-2` that claims the file. */
export function queueOf(holder: Partial<Entry>): Queue {
  const queued = resumeQueue(enqueue(emptyQueue(3), [ticket("A11-1"), ticket("A11-2")], { choice: { model: "opus", effort: "high" }, now: 1 }));
  const patched = [holder, { paths: [FILE] }];
  return { ...queued, entries: queued.entries.map((entry, at) => ({ ...entry, projectRepo: REPO, blockers: [], blockersReadAt: START, ...patched[at] })) };
}

/**
 * A pool context over `queue`, its folders in a temporary directory with a worktree of {@link REPO} for `A11-1`, and `git` as given.
 * @param queue the queue the pool holds
 * @param git the git runner
 */
export function contextOf(queue: Queue, git: Git) {
  const root = temporaryDirectory("hey-595-");
  mkdirSync(join(root, "worktrees", "A11-1", REPO, ".git"), { recursive: true });
  const { store, now, ...reads } = stateOf(queue);
  const calls: string[][] = [];
  const settings = { worktreeRoot: join(root, "worktrees"), stateDir: join(root, "state"), clones: { [REPO]: join(root, "clone") } };
  const counted: Git = (cwd, arguments_) => { calls.push(arguments_); return git(cwd, arguments_); };
  const context = { store, settings, git: counted, readMs: 10_000, now, recordSaid: new Set<string>() } as unknown as PoolContext;
  return { ...reads, context, calls, markFile: join(root, "state", "tickets", "A11-1", "released-files.json") };
}

/** `queue` as a test reads and changes it, with the clock it moves. */
function stateOf(queue: Queue) {
  const state = { queue, now: START };
  const store = { get: () => state.queue, set: (next: Queue) => { state.queue = next; } };
  const setNow = (time: number) => { state.now = time; };
  const entry = (key = "A11-1") => state.queue.entries.find((each) => each.ticket.key === key) as Entry;
  const change = (patch: Partial<Entry>, key = "A11-1") => store.set({ ...state.queue, entries: state.queue.entries.map((each) => (each.ticket.key === key ? { ...each, ...patch } : each)) });
  return { store, setNow, entry, change, now: () => state.now };
}

/** Git as it answers for a worktree whose branch changes `changed` (path to blob) beyond a main that has held `held`, with nothing uncommitted. */
export const gitHolding = ({ changed = {}, held = {} }: Blobs = {}): Git => {
  const answers: Readonly<Record<string, string>> = { "rev-parse": "sha\n", "merge-base": "abc\n", diff: rawOf(changed), log: rawOf(held) };
  return (_cwd, arguments_) => Promise.resolve(answers[arguments_[0]] ?? "");
};

/** `files` as `git diff --raw -z` lists them. */
const rawOf = (files: Readonly<Record<string, string>>): string => Object.entries(files).map(([path, blob]) => `:100644 100644 0000000 ${blob} M\0${path}\0`).join("");
