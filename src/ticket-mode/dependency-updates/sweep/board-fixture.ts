/**
 * The sweep rig the dependency-updates tests share: a fake code host, an in-memory queue, a stub tracker and a state file in a temporary directory, with the settings each test replaces.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../../../lib/tmp-fixture.ts";
import { DEPENDENCY_PULL_AUTHOR } from "../../../plugins/contracts/code-host.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { emptyQueue, writerEnded } from "../../queue-store/queue.ts";
import { type Queue, type RunChoice } from "../../queue/queue-entries-and-outcomes.ts";
import { type Ticket } from "../../ticket-source/source.ts";
import { dependencyUpdateSweep, type DependencySweepDeps } from "../sweep.ts";
import { type TicketRequest } from "../request.ts";
import { type DependencyState, type Entry } from "../filed.ts";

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

/** The arguments of the rig's `major`: each field defaults as the one fixed pull request does. */
export type MajorPull = { number?: number; title?: string; body?: string; headRefName?: string };

type Host = ReturnType<typeof createFakeCodeHost>;
type Queued = { keys: string[]; choice: RunChoice; plan: boolean };
type Store = { get: () => Queue; set: (next: Queue) => void };
type World = ReturnType<typeof worldOf>;
type Clock = ReturnType<typeof clockOf>;
type Deps = { host: Host; world: World; store: Store; statePath: string; queued: Queued[]; logs: string[]; clock: Clock };

/**
 * The sweep rig: a fake code host, an in-memory queue, a stub tracker and a state file in a temporary directory, with the settings `over` replaces. `again` is a restart: a new sweep over the same file and queue.
 * @param over the settings the rig replaces, each field one of the defaults
 */
export function board(over: Overrides = {}) {
  const host = createFakeCodeHost("fake-worker");
  host.seedRepository(REPO);
  const world = worldOf(over);
  const deps: Deps = { host, world, store: world.queue, statePath: join(tmpDir("dependency-updates-"), "dependency-tickets.json"), queued: [], logs: [], clock: clockOf() };
  const make = () => dependencyUpdateSweep(sweepOptions(over, deps));
  const sweep = make();
  return { ...deps, sweep, again: make, ...timeOf(deps), ...writersOf(deps), ...pullsOf(host), ...flowsOf(deps, sweep) };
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

function sweepOptions(over: Overrides, deps: Deps): DependencySweepDeps {
  return {
    ...placesOf(over, deps),
    ...cloneKeyOf(over),
    ...choicesOf(over, deps),
    ...releaseOf(over, deps.world),
    ...requestsOf(over.requests),
    queueTickets: queueTicketsOf(over, deps),
  };
}

function placesOf(over: Overrides, deps: Deps) {
  return {
    codeHost: deps.host,
    source: { read: trackerRead(over, deps.world) },
    store: deps.store,
    statePath: deps.statePath,
    dependencyEpic: over.dependencyEpic === undefined ? DEPENDENCY_EPIC : over.dependencyEpic,
    toolRepository: over.toolRepository ?? null,
    repositories: over.repositories ?? (() => [REPO]),
    clones: over.clones ?? {},
  };
}

function trackerRead(over: Overrides, world: World): (key: string) => Promise<Ticket | null> {
  return (key) => {
    if (key !== DEPENDENCY_EPIC) return Promise.resolve(over.sourceHas === false ? null : ({ key, title: key } as Ticket));
    const epic = world.epic.get();
    return epic === "throws" ? Promise.reject(new Error("the tracker is down\nat somewhere")) : Promise.resolve(epic);
  };
}

function cloneKeyOf(over: Overrides): Pick<DependencySweepDeps, "cloneKeyOf"> {
  return over.cloneKeyOf === undefined ? {} : { cloneKeyOf: over.cloneKeyOf };
}

function choicesOf(over: Overrides, deps: Deps) {
  return {
    writer: () => (over.writer === undefined ? { model: "opus", effort: "high" } : over.writer),
    runChoice: () => ({ model: "sonnet", effort: "medium" }),
    wake: () => {},
    now: () => deps.clock.at,
    log: (line: string) => deps.logs.push(line),
  };
}

function releaseOf(over: Overrides, world: World): Pick<DependencySweepDeps, "release"> {
  return over.handsNoRelease === true ? {} : { release: () => world.release.get() };
}

function requestsOf(requests: readonly TicketRequest[] | undefined): Pick<DependencySweepDeps, "requests"> {
  return requests === undefined ? {} : { requests: () => requests };
}

function queueTicketsOf(over: Overrides, { world, store, queued }: Deps): DependencySweepDeps["queueTickets"] {
  return (tickets: readonly Ticket[], choice: RunChoice, options: { plan: boolean }): void => {
    if (over.queueRefuses === true) throw new Error("A11-300 is a parent");
    if (over.queueSaveFails === true) {
      store.set({ ...world.queue.get(), entries: [...world.queue.get().entries, ...tickets.map((ticket) => ({ ticket }) as Queue["entries"][number])] });
      throw new Error("ENOSPC: no space left on device");
    }
    queued.push({ keys: tickets.map(({ key }) => key), choice, plan: options.plan });
  };
}

function timeOf({ clock, world }: Deps) {
  return {
    advance: (ms: number) => clock.advance(ms),
    moveTo: (next: string) => world.release.set(next),
    setEpic: (next: Ticket | null | "throws") => world.epic.set(next),
  };
}

function writersOf(deps: Deps) {
  return {
    holds(tickets: Record<string, Entry>, reruns: Record<string, string> = {}) {
      writeFileSync(deps.statePath, JSON.stringify({ tickets, reruns }));
    },
    writers: () => deps.store.get().writers ?? [],
    state: (): DependencyState => JSON.parse(readFileSync(deps.statePath, "utf8")),
    finish: (index: number, keys: readonly string[], failure?: string) => finishRun(deps, { index, keys, failure }),
  };
}

function finishRun({ store, clock }: Deps, { index, keys, failure }: { index: number; keys: readonly string[]; failure?: string }): void {
  const id = store.get().writers![index]!.id;
  store.set(writerEnded(store.get(), id, { ended: { tickets: keys.map((key) => ({ key, url: `https://linear.app/x/${key}`, inPick: true })), ...(failure === undefined ? {} : { failure }) }, now: clock.at }));
}

function pullsOf(host: Host) {
  return {
    major: (pull: MajorPull = {}) => majorPull(host, pull),
    group: (number = 7) => groupPull(host, number),
    red: (url: string, names: readonly string[] = ["test (ubuntu)"], over: object = {}) => redPull(host, { url, names, over }),
  };
}

function majorPull(host: Host, { number = 9, title = MAJOR_TITLE, body = `Release notes\n${CHANGELOG}`, headRefName = MAJOR_BRANCH }: MajorPull = {}) {
  return host.seedPull(REPO, number, { body, dependency: { title, headRefName, ...BOT } });
}

function groupPull(host: Host, number = 7) {
  return host.seedPull(REPO, number, { dependency: { title: GROUP_TITLE, headRefName: GROUP_BRANCH, ...BOT } });
}

function redPull(host: Host, { url, names = ["test (ubuntu)"], over = {} }: { url: string; names?: readonly string[]; over?: object }): void {
  Object.assign(host.pullAt(url)!, { feedback: { failing: ["gate"], failures: names.map((name) => ({ name, detailsUrl: JOB_URL })), ...over } });
  host.checksAndClaims.logs.set(JOB_URL, "2026-10-25T10:00:00Z ##[group]Run npm test\n2026-10-25T10:00:01Z Error: expected 1 to equal 2\n2026-10-25T10:00:02Z npm ERR! Test failed\n");
}

function flowsOf(deps: Deps, sweep: () => Promise<void>) {
  return {
    redGroup: (names: readonly string[] = ["test (ubuntu)"]) => redGroupOn(deps.host, names),
    majorAndGroup: () => majorAndGroupOn(deps, sweep),
    filed: (keys: readonly string[], failure?: string) => filedOn(deps, sweep, { keys, failure }),
  };
}

async function redGroupOn(host: Host, names: readonly string[]): Promise<string> {
  const { url } = groupPull(host);
  redPull(host, { url, names });
  return url;
}

async function majorAndGroupOn({ host }: Deps, sweep: () => Promise<void>): Promise<void> {
  majorPull(host, { number: 9 });
  await redGroupOn(host, ["test (ubuntu)"]);
  await sweep();
  await sweep();
}

async function filedOn(deps: Deps, sweep: () => Promise<void>, { keys, failure }: { keys: readonly string[]; failure?: string }): Promise<void> {
  majorPull(deps.host);
  await sweep();
  finishRun(deps, { index: 0, keys, failure });
  await sweep();
  await sweep();
}
