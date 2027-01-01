/** A board with workers' findings held from their runs' files, over a fake tracker, for the tests of HEY-674. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import { createFakeTracker, fakeTicket } from "../../../plugins/fakes/tracker.ts";
import { trackerWriteRoute } from "../../board-routes/tracker-write-route.ts";
import { decisionWritingRoute } from "../../decisions/decision-writing-route.ts";
import type { PoolContext } from "../../pool/pool-context.ts";
import type { Entry, Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import { findingHash, FOUND_FILE } from "../agent-filing/found.ts";
import { WRITER_REQUEST_FILE, writerRequestId } from "../agent-filing/writer-requests.ts";
import { saveHeld } from "../held/held.ts";
import type { HeldEntry } from "../held/held.types.ts";
import { loadMarks } from "../held/marks.ts";
import { filingsRoute } from "../route.ts";
import { syncBoardFiling } from "../sweep.ts";
import type { BoardState, Hold, Holding, ListedView, RefusedBody } from "./into-ticket.test.types.ts";

export const NOW = new Date(2026, 11, 4, 12).getTime();

/** A finding titled `title` as a worker writes it, with the fields of `over`, its text longer than a title. */
export const finding = (title: string, over: Readonly<Record<string, unknown>> = {}) => ({ title, description: `${title}: ${"evidence ".repeat(150)}end of ${title}`, existing: null, escalation: null, ...over });

export const idOf = (run: string, title: string): string => `found:${run}:${findingHash(title)}`;

export const requestIdOf = (run: string, request: string): string => writerRequestId(run, request);

/**
 * A board over a temporary directory and a fake tracker of team A11, holding nothing yet.
 * @param options the daily cap of its filing pass
 * @param options.dailyCap how many findings a pass may file a day: none unless given
 */
export function findingsBoard({ dailyCap = 0 } = {}) {
  const board = boardState(dailyCap);
  return { ...board, ...holding(board.stateDir), ...calls(board), marks: () => loadMarks(board.stateDir), ticketsFiled: () => ticketsOf(board.tracker) };
}

/** The state, the tracker and the dependencies of a board whose pass files at most `dailyCap` a day. */
function boardState(dailyCap: number) {
  const stateDirectory = temporaryDirectory("into-ticket-");
  const tracker = createFakeTracker([fakeTicket("A11-9", { team: "A11", title: "A run", description: "## Problem\n\nIt is red.\n" })]);
  tracker.setFiling({ teams: ["A11"], labels: { A11: ["Ticket mode"] } });
  const entries: Entry[] = [];
  const settings = { stateDir: stateDirectory, filing: { afterHours: 6, dailyCap } };
  const queue = (): Queue => ({ entries }) as unknown as Queue;
  const dependencies = { source: tracker as unknown as TicketSource, now: () => NOW, stateDir: stateDirectory, queue };
  return { stateDir: stateDirectory, tracker, entries, settings, dependencies };
}

/** How findings are written to their runs' files and held on the board of `stateDirectory`. */
function holding(stateDirectory: string) {
  const hold = holdOn(stateDirectory);
  return { hold, found: foundOn(stateDirectory, hold), requested: requestedOn(stateDirectory, hold) };
}

/** Holds a filing on the board of `stateDirectory`, each one a millisecond older than the last. */
function holdOn(stateDirectory: string) {
  const held: HeldEntry[] = [];
  return (entry: Holding): string => {
    held.push({ why: "cap", escalation: null, since: NOW - held.length, ...entry });
    saveHeld(stateDirectory, held);
    return entry.id;
  };
}

/** Writes the findings of one run to its file on the board of `stateDirectory`, and holds each with `hold`. */
const foundOn = (stateDirectory: string, hold: Hold) => (run: string, ...findings: ReturnType<typeof finding>[]): string[] => {
  writeRunFile(stateDirectory, [run, FOUND_FILE], findings);
  return findings.map(({ title }) => hold({ id: idOf(run, title), title, runKey: run }));
};

/** Writes one run's writer request to its file on the board of `stateDirectory`, and holds it with `hold`. */
const requestedOn = (stateDirectory: string, hold: Hold) => (run: string, request: string): string => {
  writeRunFile(stateDirectory, [run, WRITER_REQUEST_FILE], [{ request }]);
  return hold({ id: requestIdOf(run, request), title: request.slice(0, 120), runKey: run });
};

/** Writes `content` as the file `name` of `run`'s ticket folder under `stateDirectory`. */
function writeRunFile(stateDirectory: string, [run, name]: readonly [string, string], content: unknown): void {
  mkdirSync(ticketDirectory({ stateDir: stateDirectory }, run), { recursive: true });
  writeFileSync(join(ticketDirectory({ stateDir: stateDirectory }, run), name), JSON.stringify(content));
}

/** The calls the tests make of `board`. */
function calls(board: BoardState) {
  return { file: fileOf(board), decide: decideOf(board), listed: () => listedOf(board.stateDir), dismiss: (id: string) => dismissed(board.stateDir, id), pass: passOf(board) };
}

/** `file_ticket`'s route on a board of `dependencies`. */
const fileOf = ({ dependencies }: BoardState) => async (body: Readonly<Record<string, unknown>>): Promise<[number, Record<string, unknown>]> => {
  const answer = await trackerWriteRoute(dependencies, { method: "POST", path: "/api/tracker/tickets", body: { title: "fix: held", confirm: true, ...body } });
  assert.ok(answer);
  return answer as [number, Record<string, unknown>];
};

/** `add_decision`'s route on a board of `dependencies`, `settings` and the queue's `entries`. */
const decideOf = ({ dependencies, settings, entries }: BoardState) => async (key: string, body: Readonly<Record<string, unknown>>): Promise<[number, Record<string, unknown>]> => {
  const board = { source: dependencies.source, settings, now: () => NOW, store: { get: () => ({ entries }), set: () => {} }, tellDecision: async () => ({ kind: "none-live" }) };
  return await decisionWritingRoute(board as never, { verb: "decision", key, body }) as [number, Record<string, unknown>];
};

/** The filing pass of a board of `tracker`, `settings` and the queue's `entries`. */
const passOf = ({ tracker, settings, entries }: BoardState) => {
  const context = { source: tracker, store: { get: () => ({ entries }) }, settings, now: () => NOW } as unknown as PoolContext;
  return () => syncBoardFiling(context, () => {});
};

/** The ids that `filings` lists as held on the board of `stateDirectory`. */
function listedOf(stateDirectory: string): string[] {
  const [, view] = filingsRoute({ stateDir: stateDirectory, now: () => NOW }, { method: "GET", path: "/api/filings", body: {}, query: new URLSearchParams("state=held") }) as [number, ListedView];
  return view.groups.flatMap(({ members }) => members.map(({ id }) => id));
}

const dismissed = (stateDirectory: string, id: string) => filingsRoute({ stateDir: stateDirectory, now: () => NOW }, { method: "POST", path: "/api/filings/dismiss", body: { id, reason: "no" } }) as [number, RefusedBody];

const ticketsOf = (tracker: ReturnType<typeof createFakeTracker>): number => Array.from({ length: 5 }, (_, at) => tracker.ticketOf(`FAKE-${at + 1}`)).filter((ticket) => ticket !== undefined).length;
