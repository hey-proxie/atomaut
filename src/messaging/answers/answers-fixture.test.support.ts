/**
 * Shared fixture for the answers tests: the request row, the ledger and the GitHub writer the answers path runs over, and the orders port that records each order.
 */

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";

import { buttonData, createAnswers } from "../answers.ts";
import type { Answered, RowRef } from "../answers.types.ts";
import { createInbound } from "../inbound.ts";
import type { Handled } from "../inbound.types.ts";
import { createLedger, deliveryLine, readLedgerLines, STATUS } from "../ledger/ledger.ts";
import { NEEDS_CHAIRMAN } from "../sources/requests.ts";
import { STEPS } from "./answer-writes.ts";
import type { AcceptedUpdate, FixtureLedger, FixtureOrder, FixtureRow, FixtureSession, FixtureWorld, GithubCall, GithubState, HarnessOptions, JsAnswersFactory, LedgerOpener, OrdersOutcome, PressOptions, Reply, ReplyOptions } from "./answers-fixture.types.ts";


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
const ledgerCounter = { count: 0 };

export type Rig = ReturnType<typeof harness>;

export async function assertAlreadyAnswered(rig: Rig, id: number, data: string) {
  const result = (await rig.hear(press((id), { data: (data) })));
  assert.equal(result.reason, "already-answered", data);
  assert.equal(result.clearKeyboard, ASK_REF);
}

/**
 * A press under bot message `options.messageId` (default: the ask), with the button `options.data` (default: A).
 * @param id the update id, which the callback query is named after
 * @param options the press's own fields
 * @param options.data the callback data of the button pressed
 * @param options.messageId the bot message the press is under
 */
export function press(id: number, { data = buttonData("A"), messageId = Number(ASK_REF), ...more }: PressOptions = {}) {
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
export function reply(id: number, text: string, { replyTo = Number(ASK_REF), ...more }: ReplyOptions = {}) {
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
 * @param options the harness's own fields
 * @param options.initial the row the fixture GitHub starts with
 * @param options.orders the orders port a test injects, or undefined
 */
export function harness({ initial = openRow(), orders }: HarnessOptions = {}) {
  const { path, now } = clockedLedger();
  const github = fixtureGithub(initial);
  const ledger = () => createLedger({ path, now });
  seedAskAndReminder(ledger());
  const session = sessionOver(ledger, { github, now, orders });
  return { ...session, github, path, lines: () => readLedgerLines(path), raw: () => readFileSync(path, "utf8") };
}

function clockedLedger() {
  const path = join(scratch, `ledger-${ledgerCounter.count += 1}.jsonl`);
  let at = Date.parse("2026-10-02T10:00:00Z");
  return { path, now: () => at += 1000 };
}

function seedAskAndReminder(seed: FixtureLedger) {
  for (const [ref, kind] of [[ASK_REF, "request"], [REMINDER_REF, "reminder"]]) {
    seed.append(deliveryLine({ key: KEY, provider: "fake", status: STATUS.sent, providerMessageId: ref, kind, stateHash: "h", text: `row ${ROW} needs you\nhttps://github.com/${REPO}/issues/${ROW}` }));
  }
}

function sessionOver(ledger: LedgerOpener, world: FixtureWorld) {
  const session: FixtureSession = sessionParts(ledger, world);
  const heard = (update: unknown) => heardBy(session, update);
  return {
    heard,
    hear: async (update: unknown): Promise<Reply> => replyOf(await heard(update)),
    handled: (update: unknown): Handled => session.inbound.handle(update),
    minted: (update: unknown) => mintedBy(session, update),
    answers: () => ({ answer: (accepted: unknown) => replyTo(session.answers.answer(accepted)) }),
    restart: () => Object.assign(session, sessionParts(ledger, world)),
  };
}

/** The reply of `answering`, an answer under way: the caller starts it, so a refusal it throws at once stays a throw. */
const replyTo = async (answering: ReturnType<FixtureSession["answers"]["answer"]>): Promise<Reply> => replyOf(await answering);

function sessionParts(ledger: LedgerOpener, world: FixtureWorld): FixtureSession {
  const inbound = createInbound({ ledger: ledger(), chairman: CHAIRMAN });
  return { inbound, answers: createAnswers(setupOf(ledger, world)) };
}

function setupOf(ledger: LedgerOpener, world: FixtureWorld) {
  return { ledger: ledger(), github: world.github, chairman: CHAIRMAN, answerLabel: ANSWER_LABEL, now: world.now, orders: world.orders };
}

async function heardBy(session: FixtureSession, update: unknown): Promise<Answered> {
  const handled = session.inbound.handle(update);
  assert.equal(handled.action, "forward", `the update was not forwarded: ${JSON.stringify(handled)}`);
  return session.answers.answer(acceptedOf(handled));
}

function mintedBy(session: FixtureSession, update: unknown): AcceptedUpdate {
  const handled = session.inbound.handle(update);
  assert.equal(handled.action, "forward");
  return acceptedOf(handled);
}

export function replyOf(answered: Answered): Reply {
  if (answered.action !== "reply") throw new TypeError(`the answer was not a reply: ${answered.action}`);
  return answered;
}

export function acceptedOf(handled: Handled): AcceptedUpdate {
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

function attempt(state: GithubState, op: string, argument?: string) {
  const call: GithubCall = { op, arg: argument };
  state.calls.push(call);
  if (state.failOnce.delete(op)) throw new Error(`${op} failed (503)`);
}

function rowIn(state: GithubState, ref: RowRef): FixtureRow {
  const row = state.rows.get(`${ref.repo}#${ref.number}`);
  if (row === undefined) throw new TypeError(`no fixture row ${ref.repo}#${ref.number}`);
  return row;
}

/** @param lines @returns {string[]} the steps recorded as done, in order */
export function stepsDone(lines: ReturnType<typeof readLedgerLines>): string[] {
  return lines.filter((line) => line.direction === "answer" && STEPS.includes(String(line.step))).map((line) => String(line.step));
}

/** An orders port that records each order and answers as `outcome` says. */
export function fixtureOrders(outcome: OrdersOutcome = queuedOutcome()) {
  const calls: FixtureOrder[] = [];
  return { calls, outcome, liaison: async (order: FixtureOrder) => { calls.push(order); return outcome; } };
}

/** The outcome an orders port gives when it queues the order. */
function queuedOutcome(): OrdersOutcome {
  return { queued: true, say: "queued for liaison, handoff h1", handoff: "h1", taker: null, told: null };
}

/**
 * `createAnswers` as a JavaScript caller reaches it: the compiler does not check what such a caller passes, and the refusals the tests name are the runtime's own.
 */
export const answersFromJs: JsAnswersFactory = { create: createAnswers };
