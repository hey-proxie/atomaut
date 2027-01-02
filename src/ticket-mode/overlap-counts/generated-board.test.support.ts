/** A queue of the shape of a busy board, generated: the same for the same sizes. It holds each kind of claim and wait the overlap rule reads (HEY-716). */
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { BoardSizes } from "./generated-board.test.types.ts";

export const AGENTS_SHAPE: BoardSizes = { finished: 600, queued: 27, running: 8 };

const REPOSITORY = "app";
const FILES = 40;
const NOW = 1_000_000;

const keyOf = (nth: number): string => `APP-${nth}`;
const fileOf = (nth: number): string => `src/area-${nth % FILES}.ts`;
const urlOf = (nth: number): string => `https://github.com/x/app/pull/${nth}`;

const common = (nth: number): Pick<Entry, "ticket" | "repos" | "model" | "effort" | "projectRepo" | "queuedAt" | "blockers" | "blockersReadAt"> =>
  ({ ticket: { key: keyOf(nth), title: keyOf(nth), description: "", branch: `work/app-${nth}` } as unknown as Entry["ticket"], repos: [], model: "m", effort: "low", projectRepo: REPOSITORY, queuedAt: 100 + nth, blockers: [], blockersReadAt: NOW });

const pullsOfRun = (nth: number, files: readonly string[] | undefined): Partial<Entry> => ({
  outcome: { kind: "ready-pr", prs: [{ url: urlOf(nth), repo: REPOSITORY }], reason: "" } as unknown as Entry["outcome"],
  pullStates: { [urlOf(nth)]: "open" },
  ...(files !== undefined && { pullFiles: { [urlOf(nth)]: [...files] } }),
});

/**
 * The queue of `sizes` runs: the finished first, then those at work, then the queued.
 * @param sizes how many runs of each phase
 */
export function generatedQueue(sizes: BoardSizes = AGENTS_SHAPE): Queue {
  const first = sizes.finished + 1;
  const entries = [
    ...Array.from({ length: sizes.finished }, (_, at) => finished(at + 1)),
    ...Array.from({ length: sizes.running }, (_, at) => running(first + at, at, first + sizes.running)),
    ...Array.from({ length: sizes.queued }, (_, at) => queued(first + sizes.running + at, at, first)),
  ];
  return { entries, max: sizes.running, paused: false };
}

/** The queued run `nth`: by its place `at` after the run `first` at work, planned, claiming its whole repository, reserving, blocked, stacked on a run at work, or sharing one file with a run in review. */
function queued(nth: number, at: number, first: number): Entry {
  if (at % 9 === 2 || at % 9 === 3) return startable(nth, at, first);
  const base = { ...common(nth), phase: "queued", paths: [`app:${fileOf(at * 3)}`, `app:src/folder-${at % 5}/x.ts`, "app:src/APP-9999/y.ts"] } as Entry;
  if (at % 9 === 4) return { ...common(nth), phase: "queued", projectRepo: at === 4 ? "other" : REPOSITORY } as Entry;
  if (at % 9 === 5) return { ...base, reservedSince: 50 + at, waitedPaths: [`app:${fileOf(at * 3)}`] };
  if (at % 9 === 6) return { ...base, blockers: [{ key: keyOf(first), state: "started", status: "In Progress", pulls: {} }] };
  if (at % 9 === 7) return { ...base, overlapStack: { key: keyOf(first), repo: REPOSITORY, branch: `work/app-${first}`, head: null, url: null, shared: null, others: [] } };
  if (at % 9 === 8) return { ...base, paths: [`app:${fileOf(20 * (1 + (at % 5)))}`] };
  return base;
}

/** The queued run `nth`, at place `at`, in a repository with few holders, so that some start: one stacked on the run at work that pushed (the fifth from `first`), or one of two that name the same new file. */
function startable(nth: number, at: number, first: number): Entry {
  const base = { ...common(nth), phase: "queued", projectRepo: "third" } as Entry;
  if (at % 9 === 3) return { ...base, paths: [`third:src/new-${Math.floor(at / 18)}.ts`] };
  const below = keyOf(first + 4);
  return { ...base, paths: ["third:src/base.ts"], overlapStack: { key: below, repo: "third", branch: `work/app-${first + 4}`, head: "abc123", url: null, shared: null, others: [] } };
}

/** The run `nth` at work: by its place `at`, waiting or released for the run `first`, with a plan, with files released, parked on a declared wait, or with no file known, so it holds its repository. */
function running(nth: number, at: number, first: number): Entry {
  const base = { ...common(nth), phase: "running", paths: [`app:${fileOf(at)}`, `app:src/folder-${at % 3}/`] } as Entry;
  if (at === 4) return { ...common(nth), phase: "running", projectRepo: "third", paths: ["third:src/base.ts"], pushed: { repo: "third", head: "abc123" } } as unknown as Entry;
  if (at === 1) return { ...base, fileRelease: { out: [{ path: `app:${fileOf(at)}`, key: keyOf(first) }] } as unknown as Entry["fileRelease"] };
  if (at === 2) return { ...base, paths: [`app:${fileOf(0)}`], working: { waiting: true, waits: [{ kind: "ticket", key: keyOf(first) }] } as unknown as Entry["working"] };
  if (at === 3) return { ...common(nth), phase: "running", projectRepo: "other" } as Entry;
  return base;
}

/** The finished run `nth`: most merged long ago, some in review, one of those with its files unread and one with a list cut short. */
function finished(nth: number): Entry {
  const base = { ...common(nth), phase: "finished", trackerState: "started" } as Entry;
  if (nth % 20 === 0) return { ...base, ...pullsOfRun(nth, nth % 100 === 0 ? undefined : [fileOf(nth), nth % 120 === 0 ? "" : fileOf(nth + 1)]) };
  return { ...base, ...pullsOfRun(nth, [fileOf(nth)]), pullStates: { [urlOf(nth)]: "merged" }, trackerState: "completed" };
}
