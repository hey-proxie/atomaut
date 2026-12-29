/**
 * The sweep rig the dependency-updates tests share: a fake code host, an in-memory queue, a stub tracker and a state file in a temporary directory, with the settings each test replaces.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { present } from "../../../lib/present.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { DEPENDENCY_PULL_AUTHOR } from "../../../plugins/contracts/code-host.ts";
import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { createCallLedger } from "../../outside-calls/call-outcomes.ts";
import { type Queue, type RunChoice } from "../../queue/queue-entries-and-outcomes.ts";
import { emptyQueue, writerEnded } from "../../queue-store/queue.ts";
import { RepeatedReads } from "../../repeated-reads/repeated-reads.ts";
import type { DependencySweepDependencies } from "../context.types.ts";
import type { DependencyState, Entry } from "../filed.types.ts";
import type { TicketRequest } from "../request.types.ts";
import { dependencyUpdateSweep } from "../sweep.ts";
import type { DependencySweep } from "../sweep.types.ts";
import type { Dependencies, FiledOptions, Host, MajorPull, Overrides, QueueAddOptions, ReadTicket, RedPullOptions, RunEndOptions } from "./board-fixture.types.ts";

export const REPO = "o/r";
const BOT = { author: DEPENDENCY_PULL_AUTHOR } as const;
export const MAJOR_TITLE = "deps: bump @x/y from 1.4.0 to 2.0.0";
export const MAJOR_BRANCH = "dependabot/npm_and_yarn/x/y-2.0.0";
const GROUP_TITLE = "deps: bump the minor-and-patch group with 3 updates";
const GROUP_BRANCH = "dependabot/npm_and_yarn/minor-and-patch-0123456789abcdef";
export const JOB_URL = "https://github.com/o/r/actions/runs/5/job/6";
export const CHANGELOG = "https://github.com/x/y/releases/tag/v2.0.0";

/** The epic the board's settings name (`tickets.dependencyEpic`) in these tests. */
export const DEPENDENCY_EPIC = "A11-251";



export type World = ReturnType<typeof worldOf>;
export type Clock = ReturnType<typeof clockOf>;

/**
 * The sweep rig: a fake code host, an in-memory queue, a stub tracker and a state file in a temporary directory, with the settings `over` replaces. `again` is a restart: a new sweep over the same file and queue.
 * @param over the settings the rig replaces, each field one of the defaults
 */
export function board(over: Overrides = {}) {
  const host = createFakeCodeHost("fake-worker");
  host.seedRepository(REPO);
  const world = worldOf(over);
  const dependencies: Dependencies = { host, world, store: world.queue, statePath: join(temporaryDirectory("dependency-updates-"), "dependency-tickets.json"), queued: [], logs: [], clock: clockOf() };
  const make = () => dependencyUpdateSweep(sweepOptions(over, dependencies));
  const sweep = make();
  return { ...dependencies, sweep, again: make, ...timeOf(dependencies), ...writersOf(dependencies), ...pullsOf(host), ...flowsOf(dependencies, sweep) };
}

function worldOf(over: Overrides) {
  return {
    queue: cellOf<Queue>({ ...emptyQueue(2), paused: false }),
    release: cellOf<string | null>(over.release === undefined ? "v1.0.0" : over.release),
    epic: cellOf(epicOf(over)),
  };
}

function epicOf(over: Overrides): Ticket | null | "throws" {
  return over.epic === undefined ? ({ key: DEPENDENCY_EPIC, title: "Dependencies", team: "A11" } as Ticket) : over.epic;
}

function cellOf<T>(initial: T) {
  let value = initial;
  return {
    get: (): T => value,
    set: (next: T): void => {
      value = next;
    },
  };
}

function clockOf() {
  const cell = cellOf(1_700_000_000_000);
  return {
    get at(): number {
      return cell.get();
    },
    advance: (ms: number): void => cell.set(cell.get() + ms),
  };
}

function sweepOptions(over: Overrides, dependencies: Dependencies): DependencySweepDependencies {
  return {
    ...placesOf(over, dependencies),
    ...cloneKeyOf(over),
    ...choicesOf(over, dependencies),
    ...releaseOf(over, dependencies.world),
    ...requestsOf(over.requests),
    ...(over.foundNothing !== undefined && { foundNothing: over.foundNothing }),
    queueTickets: queueTicketsOf(over, dependencies),
  };
}

function placesOf(over: Overrides, dependencies: Dependencies) {
  return {
    codeHost: dependencies.host,
    source: { read: trackerRead(over, dependencies.world) },
    store: dependencies.store,
    statePath: dependencies.statePath,
    dependencyEpic: over.dependencyEpic === undefined ? DEPENDENCY_EPIC : over.dependencyEpic,
    toolRepository: over.toolRepository ?? null,
    repositories: over.repositories ?? (() => [REPO]),
    clones: over.clones ?? {},
  };
}

function trackerRead(over: Overrides, world: World): ReadTicket {
  return (key) => {
    if (key !== DEPENDENCY_EPIC) return Promise.resolve(over.sourceHas === false ? null : ({ key, title: key } as Ticket));
    const epic = world.epic.get();
    return epic === "throws" ? Promise.reject(new Error("the tracker is down\nat somewhere")) : Promise.resolve(epic);
  };
}

function cloneKeyOf(over: Overrides): Pick<DependencySweepDependencies, "cloneKeyOf"> {
  return over.cloneKeyOf === undefined ? {} : { cloneKeyOf: over.cloneKeyOf };
}

function choicesOf(over: Overrides, dependencies: Dependencies) {
  return {
    writer: () => (over.writer === undefined ? { model: "opus", effort: "high" } : over.writer),
    runChoice: () => ({ model: "sonnet", effort: "medium" }),
    wake: () => {},
    now: () => dependencies.clock.at,
    log: (line: string) => { dependencies.logs.push(line); },
    reads: new RepeatedReads({ now: () => dependencies.clock.at, calls: createCallLedger(() => dependencies.clock.at), log: (line) => { dependencies.logs.push(line); } }),
  };
}

function releaseOf(over: Overrides, world: World): Pick<DependencySweepDependencies, "release"> {
  return over.handsNoRelease === true ? {} : { release: () => world.release.get() };
}

function requestsOf(requests: readonly TicketRequest[] | undefined): Pick<DependencySweepDependencies, "requests"> {
  return requests === undefined ? {} : { requests: () => requests };
}

function queueTicketsOf(over: Overrides, { world, store, queued }: Dependencies): DependencySweepDependencies["queueTickets"] {
  return (tickets: readonly Ticket[], choice: RunChoice, options: QueueAddOptions): void => {
    if (over.queueRefuses === true) throw new Error("A11-300 is a parent");
    if (over.queueSaveFails === true) {
      store.set({ ...world.queue.get(), entries: [...world.queue.get().entries, ...tickets.map((ticket) => ({ ticket }) as Queue["entries"][number])] });
      throw new Error("ENOSPC: no space left on device");
    }
    queued.push({ keys: tickets.map(({ key }) => key), choice, plan: options.plan });
  };
}

function timeOf({ clock, world }: Dependencies) {
  return {
    advance: (ms: number) => clock.advance(ms),
    moveTo: (next: string) => world.release.set(next),
    setEpic: (next: Ticket | null | "throws") => world.epic.set(next),
  };
}

function writersOf(dependencies: Dependencies) {
  return {
    holds(tickets: Record<string, Entry>, reruns: Record<string, string> = {}) {
      writeFileSync(dependencies.statePath, JSON.stringify({ tickets, reruns }));
    },
    writers: () => dependencies.store.get().writers ?? [],
    state: (): DependencyState => JSON.parse(readFileSync(dependencies.statePath, "utf8")),
    finish: (index: number, keys: readonly string[], failure?: string) => finishRun(dependencies, { index, keys, failure }),
  };
}

function finishRun({ store, clock }: Dependencies, { index, keys, failure }: RunEndOptions): void {
  const id = present(store.get().writers, "the writer run at the given index")[index].id;
  store.set(writerEnded(store.get(), id, { ended: { tickets: keys.map((key) => ({ key, url: `https://linear.app/x/${key}`, inPick: true })), ...(failure !== undefined && { failure }) }, now: clock.at }));
}

function pullsOf(host: Host) {
  return {
    major: (pull: MajorPull = {}) => majorPull(host, pull),
    group: (number = 7) => groupPull(host, number),
    red: (options: RedPullOptions) => redPull(host, options),
  };
}

function majorPull(host: Host, { number = 9, title = MAJOR_TITLE, body = `Release notes\n${CHANGELOG}`, headRefName = MAJOR_BRANCH }: MajorPull = {}) {
  return host.seedPull(REPO, number, { body, dependency: { title, headRefName, ...BOT } });
}

function groupPull(host: Host, number = 7) {
  return host.seedPull(REPO, number, { dependency: { title: GROUP_TITLE, headRefName: GROUP_BRANCH, ...BOT } });
}

function redPull(host: Host, { url, names = ["test (ubuntu)"], over = {} }: RedPullOptions): void {
  Object.assign(present(host.pullAt(url), "the pull request of the red group"), { feedback: { failing: ["gate"], failures: names.map((name) => ({ name, detailsUrl: JOB_URL })), ...over } });
  host.checksAndClaims.logs.set(JOB_URL, "2026-10-25T10:00:00Z ##[group]Run npm test\n2026-10-25T10:00:01Z Error: expected 1 to equal 2\n2026-10-25T10:00:02Z npm ERR! Test failed\n");
}

function flowsOf(dependencies: Dependencies, sweep: DependencySweep) {
  return {
    redGroup: (names: readonly string[] = ["test (ubuntu)"]) => redGroupOn(dependencies.host, names),
    majorAndGroup: () => majorAndGroupOn(dependencies, sweep),
    filed: (keys: readonly string[], failure?: string) => filedOn(dependencies, sweep, { keys, failure }),
  };
}

async function redGroupOn(host: Host, names: readonly string[]): Promise<string> {
  const { url } = groupPull(host);
  redPull(host, { url, names });
  return url;
}

async function majorAndGroupOn({ host }: Dependencies, sweep: DependencySweep): Promise<void> {
  majorPull(host, { number: 9 });
  await redGroupOn(host, ["test (ubuntu)"]);
  await sweep();
  await sweep();
}

async function filedOn(dependencies: Dependencies, sweep: DependencySweep, { keys, failure }: FiledOptions): Promise<void> {
  majorPull(dependencies.host);
  await sweep();
  finishRun(dependencies, { index: 0, keys, failure });
  await sweep();
  await sweep();
}
