/** module: a run with two open pull requests, on a board and a fake code host with a clock, for the tests of what a round holds (HEY-694) */
import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { finishedWith } from "../pull-reading/kept-pulls-fixture.ts";
import { type Entry, find, type Queue, replace } from "../queue/queue-entries-and-outcomes.ts";
import { finish } from "../queue/queue-transitions.ts";
import { recordPullHeads } from "../queue/review/queue-pull-heads.ts";
import type { BoardState, QueueChange } from "./round-scope-fixture.types.ts";
import { sweepMergeHolds } from "./sweep.ts";

export const KEY = "A11-1239";
export const EMULATOR = "https://github.com/a11ign/announcement-emulator/pull/552";
export const CONTROL = "https://github.com/a11ign/control/pull/300";
const REPOSITORIES: Readonly<Record<string, string>> = { [EMULATOR]: "announcement-emulator", [CONTROL]: "control" };

export const pullsAt = (...urls: readonly string[]) => urls.map((url) => ({ repo: REPOSITORIES[url], url }));

/** What the watch read of a pull request approved at `head`. */
export const approvedAt = (head: string) => ({ head, approved: true });

/** What the watch read of a pull request nobody has approved at `head`. */
export const unapprovedAt = (head: string) => ({ head, approved: false });

/** The run's entry of `queue`. */
export const entryIn = (queue: Queue): Entry => present(find(queue, KEY), "the run's entry");

/** A queue whose run ended `ready-pr` on `urls`, and whose pull requests the watch has read as `heads`. */
export function finishedRun(urls: readonly string[], heads: Readonly<Record<string, ReturnType<typeof approvedAt>>>): Queue {
  const queue = finishedWith(KEY, { kind: "ready-pr", prs: pullsAt(...urls) }, { at: 1 });
  return recordPullHeads(queue, KEY, { heads, now: 1 });
}

/** `queue` with the run's round over as `ready-pr` on `urls` at `now`. */
export const roundEnded = (queue: Queue, urls: readonly string[], now: number): Queue => finish(queue, KEY, { outcome: { kind: "ready-pr", prs: pullsAt(...urls) }, now });

/** `queue` with the run's entry in `phase`. */
export const inPhase = (queue: Queue, phase: Entry["phase"]): Queue => replace(queue, KEY, (entry) => ({ ...entry, phase }));

/** A board on `queue` over a fake code host that has both pull requests open, with a clock that each pass sets. */
export function holdingBoard(queue: Queue) {
  const board: BoardState = { queue, now: 1 };
  const host = hostOfBoth();
  const context = contextOf(board, host);
  const setClock = (time: number) => { board.now = time; };
  const pass = async (time = board.now) => {
    setClock(time);
    await sweepMergeHolds(context);
    return host.queues.holds.splice(0);
  };
  return { host, context, queue: () => board.queue, change: (next: QueueChange) => { board.queue = next(board.queue); }, setClock, pass };
}

/** A fake code host with both pull requests open. */
function hostOfBoth() {
  const host = createFakeCodeHost();
  host.seedPull("a11ign/announcement-emulator", 552);
  host.seedPull("a11ign/control", 300);
  return host;
}

/** The pool context of `board` over `host`: what the holds and the reads of them use. */
function contextOf(board: BoardState, host: ReturnType<typeof createFakeCodeHost>): PoolContext {
  return {
    codeHost: host,
    store: storeOf(board),
    settings: { stateDir: temporaryDirectory("round-scope-") },
    ownLogin: { value: null },
    reviewerMemory: { carried: new Set<string>(), looks: new Map() },
    reviewerStarted: new Set<string>(),
    now: () => board.now,
  } as unknown as PoolContext;
}

/** The queue store of `board`. */
const storeOf = (board: BoardState) => ({ get: () => board.queue, set: (next: Queue) => { Object.assign(board, { queue: next }); } });
