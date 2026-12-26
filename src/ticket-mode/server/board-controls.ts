/**
 * The POST routes a person uses to control the board: the terminal's pairing code, publish, pause, the queue's cap, and a fix counted by hand.
 */
import { homedir } from "node:os";
import { readOrNull } from "../../install/paths.ts";
import { localTerminalPort } from "../../install/terminal.ts";
import { mintTerminalCode } from "../remote-access/terminal-pair.ts";
import { countFix, interventionsView } from "../queue/interventions.ts";
import { queuePublish, setMax, pauseQueue, resumeQueue } from "../queue/queue-transitions.ts";
import type { Exposure } from "../../plugins/contracts/exposure.types.ts";
import { queueView } from "../queue-view/queue-view.ts";
import type { Json } from "../board-routes/local-http.types.ts";
import type { InterventionsView } from "../queue/interventions.types.ts";
import type { Board } from "./board-types.types.ts";

/** How long herdr web ui may take to mint a terminal pairing code before the link goes out plain (A11-93). */
const TERMINAL_PAIR_MS = 5_000;

/**
 * The terminal's pairing code (A11-93): minted here, on the terminal's own machine, and handed to the page's service only for a paired browser that follows a worker link.
 *
 * @param board the board the code is minted for
 */
export async function terminalPairRoute(board: Board): Promise<[number, unknown]> {
  const { deps, settings } = board;
  if (deps.mintTerminal !== undefined) return [200, await deps.mintTerminal()];
  const machineName = await servedName(deps.exposure);
  return [200, await mintTerminalCode(settings, localTerminalPort(settings.terminal, machineName), { home: homedir(), read: readOrNull, request: fetch, timeoutMs: TERMINAL_PAIR_MS })];
}

/**
 * The queue published: its tickets handed to the publisher, when this machine names one.
 *
 * @param board the board the queue is published on
 * @param body the request as the route was sent it
 */
export async function publishRoute(board: Board, body: Json): Promise<[number, unknown]> {
  const { settings, store, now, wake } = board;
  if (settings.publish === null) throw new Error("this machine names no tickets.publish (or its publisher is disabled), so it publishes nothing");
  store.set(queuePublish(store.get(), Array.isArray(body.keys) ? body.keys.map(String) : [], { now: now(), when: settings.publishWhen }));
  wake();
  return [200, queueView(board)];
}

/**
 * The queue paused or resumed, as the request says.
 *
 * @param board the board the queue is paused on
 * @param body the request as the route was sent it
 */
export async function pausedRoute(board: Board, body: Json): Promise<[number, unknown]> {
  const { store, wake } = board;
  if (typeof body.paused !== "boolean") throw new TypeError("paused must be true or false");
  store.set(body.paused ? pauseQueue(store.get()) : resumeQueue(store.get()));
  wake();
  return [200, queueView(board)];
}

/**
 * The queue's cap, set by hand: the page's number, or the set_max tool, which says so in `by`. A change is one line in the board's log (HEY-447).
 *
 * @param board the board the cap is set on
 * @param body the request as the route was sent it
 */
export async function maxRoute(board: Board, body: Json): Promise<[number, unknown]> {
  const { store, wake } = board;
  const before = store.get().max;
  store.set(setMax(store.get(), Number(body.max)));
  const { max } = store.get();
  if (max !== before) process.stderr.write(`ticket:serve: max set from ${before} to ${max} by ${body.by === "set_max" ? "set_max" : "the page"}\n`);
  wake();
  return [200, queueView(board)];
}

/**
 * The name the exposure answers to on this machine, or null when it has none: an exposure that serves nothing is not asked.
 *
 * @param exposure the enabled exposure plugin, or none when there is none
 */
async function servedName(exposure: Exposure | undefined): Promise<string | null> {
  return exposure === undefined || exposure.ports() === null ? null : exposure.machineName();
}

/**
 * A chairman session's fix made by hand, counted with the Needs-you cards in the health number (A11-257). The tally is a count: what was fixed is required, so a fix is never recorded blind, and `key` is the ticket
 * it was for, when it was for one. The board's log keeps both words, since the tally keeps neither. Answers the view after it.
 *
 * @param board the board whose queue is counted
 * @param board.store the queue's store, which the fix is counted in
 * @param board.now the clock the fix is counted at
 * @param body the request's body, with the `what` fixed and an optional `key`
 */
export function recordFix({ store, now }: Pick<Board, "store" | "now">, body: Json): InterventionsView {
  if (typeof body.what !== "string" || body.what.trim() === "") throw new Error("say what was fixed by hand: { \"what\": \"<what>\", \"key\": \"<ticket, optional>\" }");
  if (body.key !== undefined && typeof body.key !== "string") throw new Error("key must be a ticket key, or left out");
  store.set(countFix(store.get(), now()));
  process.stderr.write(`ticket:serve: a fix made by hand is counted${body.key === undefined ? "" : ` for ${body.key}`}: ${body.what.trim()}\n`);
  return interventionsView(store.get(), now());
}
