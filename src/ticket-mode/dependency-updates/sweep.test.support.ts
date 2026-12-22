/**
 * Split out of `src/ticket-mode/dependency-updates/sweep.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: BOT, CHANGELOG, DEPENDENCY_EPIC, GROUP_BRANCH, GROUP_TITLE, JOB_URL, MAJOR_BRANCH, MAJOR_TITLE, Overrides, REPO, TEN_MINUTES, askedAnHourOnWith, board, exhaustedGroup, failedEntry, reaskMade, refusedAgainAsksNoMore, retiredLine.
 */
// @ts-check

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { DEPENDENCY_PULL_AUTHOR } from "../../plugins/contracts/code-host.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { emptyQueue, writerEnded } from "../queue.ts";
import type { Queue, RunChoice } from "../queue/queue-entries-and-outcomes.ts";
import type { Ticket } from "../source.ts";
import { dependencyUpdateSweep, MAX_ATTEMPTS, RETRY_MS } from "./sweep.ts";
import type { DependencyState, Entry } from "./filed.ts";
import type { TicketRequest } from "./request.ts";

export const REPO = "o/r";

export const BOT = { author: DEPENDENCY_PULL_AUTHOR } as const;

export const MAJOR_TITLE = "deps: bump @x/y from 1.4.0 to 2.0.0";

export const MAJOR_BRANCH = "dependabot/npm_and_yarn/x/y-2.0.0";

export const GROUP_TITLE = "deps: bump the minor-and-patch group with 3 updates";

export const GROUP_BRANCH = "dependabot/npm_and_yarn/minor-and-patch-0123456789abcdef";

export const JOB_URL = "https://github.com/o/r/actions/runs/5/job/6";

export const CHANGELOG = "https://github.com/x/y/releases/tag/v2.0.0";

export /** The epic the board's settings name (`tickets.dependencyEpic`) in these tests. */
const DEPENDENCY_EPIC = "A11-251";

export type Overrides = Partial<{ dependencyEpic: string | null; toolRepository: string | null; repositories: () => readonly string[]; writer: { model: string; effort: string } | null; clones: Record<string, string>; cloneKeyOf: (repository: string) => string | undefined; queueRefuses: boolean; sourceHas: boolean;
  /** The add puts the ticket on the queue and then throws, as a queue whose save fails does. */
  queueSaveFails: boolean;
  /** What the tracker answers for the epic the requests' team is read from: its ticket (the default, in team A11), none, or a failed read. */
  epic: Ticket | null | "throws";
  /** The release the board runs, or null for one it cannot read. */
  release: string | null;
  /** Hand the sweep no `release` at all, as the board does. */
  handsNoRelease: boolean;
  requests: readonly TicketRequest[] }>;

export /** The writer was asked once more, its second request quotes `refusal`, and no line leaves the request to a person; then that re-ask ends having made A11-301, and two sweeps settle it. */
async function reaskMade(rig: ReturnType<typeof board>, refusal: string): Promise<void> {
  assert.equal(rig.writers().length, 2, "the writer is asked again");
  assert.ok(rig.writers()[1]!.request.includes(`> ${refusal}\n`), "with the refusal's words in its request");
  assert.ok(!rig.logs.some((line) => /a person (decides|queues it)/.test(line)), "no line leaves it to a person");
  rig.finish(1, ["A11-301"]);
  await rig.sweep();
  await rig.sweep();
}

export /** The sweep over a fake code host, an in-memory queue, a stub tracker and a state file in a temporary directory. `again` is a restart: a new sweep over the same file and queue. */
function board(over: Overrides = {}) {
  const host = createFakeCodeHost("fake-worker");
  host.seedRepository(REPO);
  let queue: Queue = { ...emptyQueue(2), paused: false };
  const store = { get: () => queue, set: (next: Queue) => { queue = next; } };
  const statePath = join(tmpDir("dependency-updates-"), "dependency-tickets.json");
  const queued: { keys: string[]; choice: RunChoice; plan: boolean }[] = [];
  const logs: string[] = [];
  const clock = { at: 1_700_000_000_000 };
  let release = over.release === undefined ? "v1.0.0" : over.release;
  const releaseDep = over.handsNoRelease === true ? {} : { release: () => release };
  const requests = over.requests;
  let epic = over.epic === undefined ? ({ key: DEPENDENCY_EPIC, title: "Dependencies", team: "A11" } as Ticket) : over.epic;
  const read = (key: string): Promise<Ticket | null> => {
    if (key !== DEPENDENCY_EPIC) return Promise.resolve(over.sourceHas === false ? null : ({ key, title: key } as Ticket));
    return epic === "throws" ? Promise.reject(new Error("the tracker is down\nat somewhere")) : Promise.resolve(epic);
  };
  const make = () => dependencyUpdateSweep({
    codeHost: host, source: { read }, store, statePath, dependencyEpic: over.dependencyEpic === undefined ? DEPENDENCY_EPIC : over.dependencyEpic, toolRepository: over.toolRepository ?? null, repositories: over.repositories ?? (() => [REPO]), clones: over.clones ?? {}, ...(over.cloneKeyOf === undefined ? {} : { cloneKeyOf: over.cloneKeyOf }),
    writer: () => (over.writer === undefined ? { model: "opus", effort: "high" } : over.writer), runChoice: () => ({ model: "sonnet", effort: "medium" }),
    ...releaseDep, ...(requests === undefined ? {} : { requests: () => requests }),
    queueTickets: (tickets, choice, options) => {
      if (over.queueRefuses === true) throw new Error("A11-300 is a parent");
      if (over.queueSaveFails === true) {
        store.set({ ...queue, entries: [...queue.entries, ...tickets.map((ticket) => ({ ticket }) as Queue["entries"][number])] });
        throw new Error("ENOSPC: no space left on device");
      }
      queued.push({ keys: tickets.map(({ key }) => key), choice, plan: options.plan });
    },
    wake: () => {}, now: () => clock.at, log: (line) => logs.push(line),
  });
  return {
    host, store, queued, logs, clock, statePath, sweep: make(), again: make,
    advance(ms: number) { clock.at += ms; },
    moveTo(next: string) { release = next; },
    holds(tickets: Record<string, Entry>, reruns: Record<string, string> = {}) {
      writeFileSync(statePath, JSON.stringify({ tickets, reruns }));
    },
    /** What the tracker answers for the epic from now on. */
    setEpic(next: Ticket | null | "throws") { epic = next; },
    writers: () => store.get().writers ?? [],
    state: (): DependencyState => JSON.parse(readFileSync(statePath, "utf8")),
    /** The writer run at `index` ends, having made `keys` (and failed with `failure`). */
    finish(index: number, keys: readonly string[], failure?: string) {
      const id = store.get().writers![index]!.id;
      store.set(writerEnded(store.get(), id, { tickets: keys.map((key) => ({ key, url: `https://linear.app/x/${key}`, inPick: true })), ...(failure === undefined ? {} : { failure }) }, clock.at));
    },
    /** A pull request the bot opened, open. */
    major(number = 9, title = MAJOR_TITLE, body = `Release notes\n${CHANGELOG}`, headRefName = MAJOR_BRANCH) {
      return host.seedPull(REPO, number, { body, dependency: { title, headRefName, ...BOT } });
    },
    group(number = 7) {
      return host.seedPull(REPO, number, { dependency: { title: GROUP_TITLE, headRefName: GROUP_BRANCH, ...BOT } });
    },
    /** A group the bot opened that is red, and a first sweep of it. */
    async redGroup(names: readonly string[] = ["test (ubuntu)"]) {
      const { url } = this.group();
      this.red(url, names);
      return url;
    },
    /** A major and a red group, and the two sweeps that ask for both. */
    async majorAndGroup() {
      this.major(9);
      await this.redGroup();
      await this.sweep();
      await this.sweep();
    },
    /** A major asked for, its writer run ended having made `keys` (and failed with `failure`), and two sweeps after. */
    async filed(keys: readonly string[], failure?: string) {
      this.major();
      await this.sweep();
      this.finish(0, keys, failure);
      await this.sweep();
      await this.sweep();
    },
    red(url: string, names: readonly string[] = ["test (ubuntu)"], over: object = {}) {
      host.pullAt(url)!.feedback = { failing: ["gate"], failures: names.map((name) => ({ name, detailsUrl: JOB_URL })), ...over };
      host.checksAndClaims.logs.set(JOB_URL, "2026-10-25T10:00:00Z ##[group]Run npm test\n2026-10-25T10:00:01Z Error: expected 1 to equal 2\n2026-10-25T10:00:02Z npm ERR! Test failed\n");
    },
  };
}

export /** Writer run `run`, a re-ask, makes a ticket the queue refuses again: no further run is asked for. */
async function refusedAgainAsksNoMore(rig: ReturnType<typeof board>, run: number): Promise<void> {
  rig.finish(run, ["A11-301"]);
  await rig.sweep();
  await rig.sweep();
  assert.equal(rig.writers().length, run + 1, "a refusal of a re-ask is asked no further time");
}

export /** An hour on, the sweep asks the writer again: run `runs` is the new one, and its request quotes `refusal`. */
async function askedAnHourOnWith(rig: ReturnType<typeof board>, runs: number, refusal: string): Promise<void> {
  rig.advance(RETRY_MS);
  await rig.sweep();
  assert.equal(rig.writers().length, runs, "asked again an hour on, as any run that made no ticket");
  assert.ok(rig.writers()[runs - 1]!.request.includes(`> ${refusal}\n`), "with the same words");
}

export /** A request whose runs made no ticket: `attempts` of them, the last `ago` ms before the rig's first sweep, recorded by `release` (none: an entry written before HEY-27). */
const failedEntry = ({ attempts = MAX_ATTEMPTS, ago = 0, release }: Readonly<{ attempts?: number; ago?: number; release?: string }> = {}): Entry =>
  ({ state: "failed", attempts, at: 1_700_000_000_000 - ago, reason: "No team is known", ...(release === undefined ? {} : { release }) });

export const TEN_MINUTES = 10 * 60 * 1000;

export const retiredLine = (key: string): string => `dependency updates: ${key} retired: its pull request is no longer open`;

export /** A rig set up `over` the defaults with lab#147 as the live file held it: red group 147, open and red at its head, rerun once already, with three failed runs, the last ten minutes ago and none recording a release. */
function exhaustedGroup(over: Overrides = {}) {
  const rig = board({ release: "v2.0.0", ...over });
  rig.red(rig.group(147).url);
  rig.holds({ "o/r#147@head-147": failedEntry({ ago: TEN_MINUTES }) }, { "o/r#147": "head-147" });
  return rig;
}
