/**
 * Shared fixture for the answers tests: the request row, the ledger and the GitHub writer the answers path runs over, and the orders port that records each order.
 */

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";

import { buttonData, createAnswers, STEPS } from "../answers.ts";
import type { Answered, Orders, RowRef } from "../answers.types.ts";
import { createInbound } from "../inbound.ts";
import type { Handled } from "../inbound.types.ts";
import { createLedger, deliveryLine, readLedgerLines, STATUS } from "../ledger/ledger.ts";
import { NEEDS_CHAIRMAN } from "../sources/requests.ts";

export const CHAIRMAN = Object.freeze({ userId: 4242, chatId: 4242 });
/** The label the done-when names. In production the wiring builds it from the vocabulary's answer prefix; here it is spelled out so the order is pinned against the literal. */
export const ANSWER_LABEL = "answer:ceo";
export const REPO = "a11ign/a11ign";
export const ROW = 2885;
export const KEY = `request:${REPO}#${ROW}`;
export const ASK_REF = "501";
export const REMINDER_REF = "502";
export const BRIEF = "**Brief for the chairman**\nShall we publish?\n<!-- chairman-options: A=publish now; B=hold -->";

export const scratch = mkdtempSync(join(tmpdir(), "messaging-answers-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
let nextLedger = 0;

export type Reply = Extract<Answered, { action: "reply" }>;
export type FixtureRow = { state: string; labels: string[]; comments: { body: string; createdAt: string; authorAssociation?: string; }[]; };
type Accepted = Extract<Handled, { action: "forward" }>["accepted"];
type Outcome = Awaited<ReturnType<Orders["liaison"]>>;
type Ledger = ReturnType<typeof createLedger>;
type World = { github: ReturnType<typeof fixtureGithub>; now: () => number; orders: Orders | undefined; };
type Session = { inbound: ReturnType<typeof createInbound>; answers: ReturnType<typeof createAnswers>; };

export type Rig = ReturnType<typeof harness>;

export async function assertAlreadyAnswered(rig: Rig, id: number, data: string) {
  const result = (await rig.hear(press((id), { data: (data) })));
  assert.equal(result.reason, "already-answered", String(data));
  assert.equal(result.clearKeyboard, ASK_REF);
}

/**
 * A press under bot message `options.messageId` (default: the ask), with the button `options.data` (default: A).
 * @param id the update id, which the callback query is named after
 * @param options the press's own fields
 * @param options.data the callback data of the button pressed
 * @param options.messageId the bot message the press is under
 */
export function press(id: number, { data = buttonData("A"), messageId = Number(ASK_REF), ...more }: { data?: string; messageId?: number; [field: string]: unknown; } = {}) {
  const message = { message_id: messageId, chat: { id: CHAIRMAN.chatId, type: "private" } };
  return { update_id: id, callback_query: { id: `cbq-${id}`, from: { id: CHAIRMAN.userId }, data, message, ...more } };
}

/**
 * A reply from the chairman to bot message `options.replyTo` (default: the ask).
 * @param id the update id
 * @param text the text the chairman typed
 * @param options the reply's own fields
 * @param options.replyTo the bot message replied to
 */
export function reply(id: number, text: string, { replyTo = Number(ASK_REF), ...more }: { replyTo?: number; [field: string]: unknown; } = {}) {
  const base = { message_id: 900 + id, from: { id: CHAIRMAN.userId }, chat: { id: CHAIRMAN.chatId, type: "private" }, text };
  return { update_id: id, message: { ...base, reply_to_message: { message_id: replyTo }, ...more } };
}

/** A harness whose GitHub write named `step` throws once, on its next call. @param {string} step */
export function harnessFailingOn(step: string) {
  const rig = harness();
  rig.github.failOnce.add(step);
  return rig;
}

/**
 * A ledger already holding the ask (sent as message 501) and a reminder (502), an inbound and an answers over it. `restart()` is a NEW process, same file.
 * The fixture clock ticks a second on every read, and `until` is taken one read before the line is stamped.
 * @param initial the row the fixture GitHub starts with
 * @param options the harness's own fields
 * @param options.orders the orders port a test injects, or undefined
 */
export function harness(initial: FixtureRow = openRow(), { orders }: { orders?: Orders; } = {}) {
  const { path, now } = clockedLedger();
  const github = fixtureGithub(initial);
  const ledger = () => createLedger({ path, now });
  seedAskAndReminder(ledger());
  const session = sessionOver(ledger, { github, now, orders });
  return { ...session, github, path, lines: () => readLedgerLines(path), raw: () => readFileSync(path, "utf8") };
}

function clockedLedger() {
  const path = join(scratch, `ledger-${nextLedger += 1}.jsonl`);
  let at = Date.parse("2026-10-02T10:00:00Z");
  return { path, now: () => at += 1000 };
}

function seedAskAndReminder(seed: Ledger) {
  for (const [ref, kind] of [[ASK_REF, "request"], [REMINDER_REF, "reminder"]]) {
    seed.append(deliveryLine({ key: KEY, provider: "fake", status: STATUS.sent, providerMessageId: ref, kind, stateHash: "h", text: `row ${ROW} needs you\nhttps://github.com/${REPO}/issues/${ROW}` }));
  }
}

function sessionOver(ledger: () => Ledger, world: World) {
  const session: Session = sessionParts(ledger, world);
  const heard = (update: unknown) => heardBy(session, update);
  return {
    heard,
    hear: async (update: unknown): Promise<Reply> => replyOf(await heard(update)),
    handled: (update: unknown): Handled => session.inbound.handle(update),
    minted: (update: unknown) => mintedBy(session, update),
    answers: () => ({ answer: (accepted: unknown) => session.answers.answer(accepted).then(replyOf) }),
    restart: () => Object.assign(session, sessionParts(ledger, world)),
  };
}

function sessionParts(ledger: () => Ledger, world: World): Session {
  const inbound = createInbound({ ledger: ledger(), chairman: CHAIRMAN });
  return { inbound, answers: createAnswers(setupOf(ledger, world)) };
}

function setupOf(ledger: () => Ledger, world: World) {
  return { ledger: ledger(), github: world.github, chairman: CHAIRMAN, answerLabel: ANSWER_LABEL, now: world.now, orders: world.orders };
}

async function heardBy(session: Session, update: unknown): Promise<Answered> {
  const handled = session.inbound.handle(update);
  assert.equal(handled.action, "forward", `the update was not forwarded: ${JSON.stringify(handled)}`);
  return session.answers.answer(acceptedOf(handled));
}

function mintedBy(session: Session, update: unknown): Accepted {
  const handled = session.inbound.handle(update);
  assert.equal(handled.action, "forward");
  return acceptedOf(handled);
}

export function replyOf(answered: Answered): Reply {
  if (answered.action !== "reply") throw new TypeError(`the answer was not a reply: ${answered.action}`);
  return answered;
}

export function acceptedOf(handled: Handled): Accepted {
  if (handled.action !== "forward") throw new TypeError(`the update was not forwarded: ${handled.action}`);
  return handled.accepted;
}

export function lastCommentOf(row: FixtureRow) {
  const last = row.comments.at(-1);
  if (last === undefined) throw new TypeError("the row has no comment");
  return last;
}

/**
 * @param more the fields that replace or add to the open row
 */
export function openRow(more: Partial<FixtureRow> = {}): FixtureRow {
  return { state: "OPEN", labels: ["ready", NEEDS_CHAIRMAN], comments: [{ body: BRIEF, createdAt: "2026-10-02T09:00:00Z", authorAssociation: "OWNER" }], ...more };
}

type Call = { op: string; arg?: string; };
type GithubState = { calls: Call[]; failOnce: Set<string>; rows: Map<string, FixtureRow>; };

/**
 * The fixture writer: records every call and applies it to `rows`. `failOnce` names a step that throws on its next call.
 * It never reaches a network, so the tests stay offline.
 * @param initial the row the fixture starts with
 */
export function fixtureGithub(initial: FixtureRow = openRow()) {
  const state: GithubState = { calls: [], failOnce: new Set(), rows: new Map([[`${REPO}#${ROW}`, initial]]) };
  return {
    ...state,
    row: (): FixtureRow => rowIn(state, { repo: REPO, number: ROW }),
    writes: () => state.calls.filter((call) => call.op !== "readRow").map((call) => call.op),
    ...writerOver(state),
  };
}

function writerOver(state: GithubState) {
  return {
    async readRow(ref: RowRef) { state.calls.push({ op: "readRow" }); return structuredClone(rowIn(state, ref)); },
    async comment(ref: RowRef, body: string) { attempt(state, "comment", body); rowIn(state, ref).comments.push({ body, createdAt: "2026-10-02T10:00:00Z" }); },
    async removeLabel(ref: RowRef, label: string) { attempt(state, "remove-label"); const row = rowIn(state, ref); row.labels = row.labels.filter((existing) => existing !== label); },
    async addLabel(ref: RowRef, label: string) { attempt(state, "set-answer"); rowIn(state, ref).labels.push(label); },
  };
}

function attempt(state: GithubState, op: string, arg?: string) {
  state.calls.push({ op, arg });
  if (state.failOnce.delete(op)) throw new Error(`${op} failed (503)`);
}

function rowIn(state: GithubState, ref: RowRef): FixtureRow {
  const row = state.rows.get(`${ref.repo}#${ref.number}`);
  if (row === undefined) throw new TypeError(`no fixture row ${ref.repo}#${ref.number}`);
  return row;
}

/** @param lines @returns {string[]} the steps recorded as done, in order */
export function stepsDone(lines: ReturnType<typeof readLedgerLines>): string[] {
  return lines.filter((line) => line.direction === "answer" && STEPS.includes(line.step)).map((line) => line.step);
}

/** An orders port that records each order and answers as `outcome` says. */
export function fixtureOrders(outcome: Outcome = { queued: true, say: "queued for liaison, handoff h1", handoff: "h1" }) {
  const calls: { text: string; messageRef: string; }[] = [];
  return { calls, outcome, liaison: async (order: { text: string; messageRef: string; }) => { calls.push(order); return outcome; } };
}

/**
 * `createAnswers` as a JavaScript caller reaches it: the compiler does not check what such a caller passes, and the refusals the tests name are the runtime's own.
 */
export const answersFromJs: { create(setup: unknown): unknown; } = { create: createAnswers };
