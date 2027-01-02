/** A board with findings held from their runs' files, and the sweep over it acting on a faked run through the board's own filing routes (HEY-675). */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { present } from "../../../lib/present.ts";
import { finding, findingsBoard, idOf, NOW } from "../../board-filing/into-ticket/findings-board.test.support.ts";
import { filingsRoute } from "../../board-filing/route.ts";
import { reopenRoute } from "../../board-filing/route/reopen.ts";
import { trackerWriteRoute } from "../../board-routes/tracker-write-route.ts";
import { QueueDatabase } from "../../queue-store/database.ts";
import { emptyQueue } from "../../queue-store/queue.ts";
import { triageRecord } from "../../queue-store/triage-runs.ts";
import { fakeSeams, REPOSITORY, verdictOf } from "../triage.test.support.ts";
import type { Group } from "../triage.types.ts";
import type { Acted, ActedOver, Board, Noted, Ticking } from "./act.test.types.ts";
import { TRIAGE_DEFAULTS } from "./setting.ts";
import { triageSweep } from "./sweep.ts";
import type { TriageSweepDependencies } from "./sweep.types.ts";

export const HOUR = 60 * 60 * 1000;
export const ACTING = { ...TRIAGE_DEFAULTS, enabled: true, act: true, goal: "Be right.", minHoursBetween: 0 };

/** A note of the run `A11-<at>` (`at` from 1) titled `title`, with what the faked judge says of it in `over`. */
export const noted = (at: number, title: string, over: Noted["over"] = {}): Noted => {
  const run = `A11-${at}`;
  return { run, title, id: idOf(run, title), over };
};

/** The group titled `title` of `ids` as the faked grouping session proposes it, with the fields of `over`. */
export const groupOf = (title: string, ids: readonly string[], over: Partial<Group> = {}): Group => ({ title, cause: `${title}, and why.`, repository: "acme/app", ids, servesGoal: true, ...over });

/**
 * A board that holds the notes of `over`, and the sweep over it, acting, with the sessions, the code host and the queue faked.
 * @param over the notes, the groups the grouping session proposes, the settings and what differs
 */
export function acting(over: ActedOver): Acted {
  const board = boardOf(over.notes);
  const faked = fakeSeams({ verdicts: over.notes.map(({ id, over: said }) => verdictOf(id, said)), groups: over.groups ?? [], ...over.fakes });
  const ticking: Ticking = { clock: { now: NOW }, queued: [], lines: [] };
  const dependencies = { ...dependenciesOf(board, ticking, over), seams: () => faked.seams, ...over.changed };
  const record = () => present(triageRecord({ stateDir: board.stateDir }), "the triage record");
  return { ...ticking, board, asked: faked.asked, dependencies, sweep: () => triageSweep(dependencies)(), filed: () => filedIn(board), record };
}

/** What the sweep is given of `board`, with the `settings` of the case, and the time of `clock`, the keys `queued` and the `lines` said. */
function dependenciesOf(board: Board, { clock, queued, lines }: Ticking, { settings = ACTING }: ActedOver): Omit<TriageSweepDependencies, "seams"> {
  return {
    settings: () => settings, stateDir: board.stateDir, queue: () => ({ ...emptyQueue(2), entries: board.entries, paused: false }), held: () => false, load: () => ({ load: 0, cores: 8 }), now: () => clock.now,
    log: (line) => { lines.push(line); }, code: async () => ({ repositories: [REPOSITORY], merged: [], failures: [] }),
    openTickets: async () => [{ key: "A11-9", title: "A run" }, ...filedIn(board).map(({ key, title }) => ({ key, title }))],
    evidence: { pullCommit: async () => "", readTicket: async () => null }, post: routesOf(board, clock), queueTicket: async (key) => { queued.push(key); return null; }, room: () => null,
  };
}

/** A board that holds the `notes`, each a defect of its own run. */
function boardOf(notes: readonly Noted[]): Board {
  const board = findingsBoard();
  mkdirSync(join(board.stateDir, "tickets"), { recursive: true });
  QueueDatabase.make(join(board.stateDir, "tickets", "board.db"), emptyQueue(2), () => {}).close();
  for (const { run, title, description } of notes) board.found(run, finding(title, { severity: "defect", ...(description !== undefined && { description }) }));
  return board;
}

/** The tickets the board filed in its fake `tracker`. */
const filedIn = ({ tracker }: Board) => Array.from({ length: 40 }, (_, at) => tracker.ticketOf(`FAKE-${at + 1}`)).flatMap((ticket) => ticket ?? []);

/** The POST routes of `board`, answered in process at the time of `clock`. */
function routesOf(board: Board, clock: Ticking["clock"]): TriageSweepDependencies["post"] {
  const filings = { stateDir: board.stateDir, now: () => clock.now };
  return async (path, body) => {
    const request = { method: "POST", path, body };
    const decision = /^\/api\/queue\/([^/]+)\/decision$/.exec(path);
    if (decision !== null) return board.decide(decision[1], body);
    const answer = await trackerWriteRoute(board.dependencies, request);
    return present(answer ?? filingsRoute(filings, request) ?? reopenRoute(filings, request), `a route for ${path}`) as [number, unknown];
  };
}
