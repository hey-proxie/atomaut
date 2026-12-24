/**
 * The delivery ledger: the lines that record each wake's delivery, the reads that say which causes still count, and the escalation and run marks written beside them.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { ESCALATED, JUDGMENT_TTL_MS, RESET, VOIDED, ledgerKeyOf } from "./seat-reset.ts";

/**
 * HOW LONG A WAKE COUNTS FOR. After this, a cause still true is asked again.
 *
 * THE LEDGER RECORDED "I SENT A PROMPT", NOT "THE WORK GOT DONE", AND THAT IS WHY THE ORG KEPT GOING
 * QUIET WITH WORK IN FRONT OF IT. Every wake was one-shot and permanent: the moment an agent was prompted
 * about a row, that key was spent for ever, so an agent that then failed, stalled, ran out of context or
 * simply did not claim left the row stranded and nothing ever offered it again.
 *
 * Measured 2026-09-18: rows #1433 and #1435 Ready and unclaimed, zero open pull requests, all eight
 * sessions idle, the gate emitting both orders correctly -- and the tick exiting QUIET, because
 * `engineers/ready-row-unclaimed/1433` and `/1435` were already in the ledger from the night before.
 *
 * I built that deliberately and wrote the justification into this file -- *"a ledger keyed on anything
 * this script chose would re-wake every tick"* -- which is true, and I solved it by never re-waking at
 * all. The answer is a WINDOW, not a choice between spam and silence.
 *
 * TWENTY MINUTES, and the number comes from the org's own liveness rule rather than from taste.
 * `product-manager.md` measures a claim as live "while its branch has a push or its row has a comment
 * from the claimant in the last four hours"; four hours is the right patience for work already begun and
 * far too long for work never begun -- a row nobody claimed sits idle for that whole window with
 * engineers free. Twenty minutes is ten ticks: long enough that an agent reading a brief and claiming a
 * row is never interrupted, short enough that a wake which did not stick costs one idle engineer twenty
 * minutes rather than a night.
 *
 * HOW MUCH OF WHAT THIS WINDOW RE-HANDS IS REDUNDANT -- a READING AT A MOMENT, re-run before quoting (#2280).
 * DEFINITION: a delivery is REDUNDANT when the same causeKey (which carries the PR head, so "the same
 * subject at the same commit") was already delivered to the same addressee -- the recorded recipient for a
 * pool order, else the key's first segment. It is a DEFECT only when the earlier delivery was younger than
 * this window (or `JUDGMENT_TTL_MS` for a judgment cause); a re-ask AFTER it is this window working.
 * MEASURED 2026-09-24T11:16Z at 65eb7e978, over the whole `wake-ledger` (2026-09-18T07:23Z onward, 1,184
 * dated deliveries, across eleven addressees -- nine named in the comment, plus `worker-4` and `worker-5`,
 * one delivery each, 0 redundant, pool orders whose recorded recipient is not the key's first segment):
 * 454 redundant, of which 447 are re-asks after the window and 7 are inside it. The 7:
 * five on 2026-09-18 before `JUDGMENT_TTL_MS` shipped, two on 2026-09-19 13:24Z one second apart in
 * lockstep (two wake processes over one ledger; cause not established). None since. The 506-of-1,046
 * reported for #2280 was NOT reproduced: 422 of the first 1,046 deliveries. `wake-rehand.test.ts` pins the
 * composed path against the seven.
 */
export const WAKE_TTL_MS = 20 * 60 * 1000;
export const NO_CLEAR_FIELD = "no-clear";

/**
 * One delivery's ledger line. The recipient rides AFTER the key, and so does `no-clear` (with an empty recipient
 * field when there is none), so `ledgerKeyOf` -- which every reader goes through -- still finds the same key and the
 * dedupe is untouched.
 * @param at the delivery's instant, in epoch milliseconds
 * @param key the cause key delivered
 * @param options the delivery's flags
 * @param options.recipient the session the delivery went to, or empty when there is none
 * @param options.noClear whether the seat was not cleared before the prompt
 */
export function ledgerLine(at: number, key: string, { recipient, noClear = false }: { recipient?: string; noClear?: boolean; } = {}): string {
  const fields = noClear ? [recipient ?? "", NO_CLEAR_FIELD] : recipient ? [recipient] : [];
  return `${[at, key, ...fields].join("\t")}\n`;
}

/**
 * The causeKeys still counted as delivered, given the clock.
 *
 * A LINE IS `<epochMs>\t<causeKey>[\t<recipient>[\tno-clear]]` (see {@link ledgerKeyOf}). Lines without a tab are read as OLD -- the format before this
 * change, written by a version that recorded no time -- and they expire immediately rather than being
 * discarded or kept for ever. Discarding them would re-wake every cause the moment this ships; keeping
 * them for ever is the bug. Expiring them is the honest reading: a wake whose age cannot be known has no
 * claim on the present.
 *
 * A missing file is an empty ledger; an unreadable one is NOT.
 *
 * WHAT THE LEDGER DELIBERATELY DOES NOT RECORD IS OUTCOME. Every `causeKey` is derived by `work-gate`
 * from GitHub state alone, so "did the work get done" is already answered by GitHub: an engineer who
 * claims a row gives it `in-progress`, the row leaves the unclaimed set, and the cause is never emitted
 * again whatever this file believes. A status column here would be a SECOND COPY of that answer, and the
 * two would disagree the first time a claim was made outside a wake. The ledger answers one question --
 * *did I just ask?* -- which is a question about time.
 *
 * IT DOES COUNT REPEATS, because a cause that keeps coming back is not a timing problem. A row offered
 * ten times and never claimed says something is wrong with the row, the prompt, or the engineer, and
 * retrying it silently for ever is the same defect as never retrying at all, only noisier.
 * A judgment cause's answer is durable, so it keeps a longer window than a delivery cause, but not an infinite one, because an answer that never expired silenced an idle queue for four hours.
 * @param path the delivery ledger's path
 * @param options the reader, the clock and the judgment causes
 * @param options.read how the file is read, the real reader by default
 * @param options.now the instant the window is measured from, in epoch milliseconds
 * @param options.judgment the causes whose answer is a judgment
 */
export function readLedger(path: string, { read = readFileSync, now = Date.now(), judgment = new Set() }: { read?: (p: any, enc: any) => any; now?: number; judgment?: Set<unknown>; } = {}): Set<string> {
  const raw = readTextIfPresent(path, read);
  if (raw === null) return new Set();
  return liveCauses(deliveryTimes(raw), now, judgment);
}

function liveCauses(times: Map<string, number[]>, now: number, judgment: Set<unknown>): Set<string> {
  const live = new Set<string>();
  for (const [key, list] of times) if (isLiveCause({ key, list, now, judgment })) live.add(key);
  return live;
}

function isLiveCause({ key, list, now, judgment }: { key: string; list: number[]; now: number; judgment: Set<unknown>; }): boolean {
  const cause = key.split("/")[1] ?? "";
  const ttl = judgment.has(cause) ? JUDGMENT_TTL_MS : WAKE_TTL_MS;
  return list.length > 0 && now - Math.max(...list) < ttl;
}

/**
 * Every counted delivery's time, per key, from the ledger's text: a line without a tab is OLD (unknown age, so not live), a malformed one
 * reads the same, and a VOIDED line takes one delivery back (#2470).
 * @param raw the ledger's text
 */
function deliveryTimes(raw: string): Map<string, number[]> {
  const times: Map<string, number[]> = new Map();
  for (const line of raw.split("\n")) countDeliveryLine(times, line);
  return times;
}

function countDeliveryLine(times: Map<string, number[]>, line: string): void {
  const text = line.trim();
  const tab = text.indexOf("\t");
  if (!text || tab === -1) return;
  const at = Number(text.slice(0, tab));
  const key = ledgerKeyOf(text.slice(tab + 1));
  if (!Number.isFinite(at) || !key) return;
  if (key.startsWith(`${VOIDED}\t`)) takeBackDelivery(times, key.slice(VOIDED.length + 1), Number(text.split("\t")[3]));
  else times.set(key, [...(times.get(key) ?? []), at]);
}

/**
 * A VOIDED LINE TAKES BACK ONE DELIVERY (#2470, done-when 11d): the one at `deliveredAt`, or the newest when that time is not on the
 * ledger. A delivery a restart killed never reached its target, so it must not keep the cause live for the window (the gate's order would
 * then be dropped as "already delivered", silently, for twenty minutes or two hours) and must not spend `MAX_DELIVERIES`.
 * @param times each cause key's delivery times, changed in place
 * @param key the cause key the voided delivery was for
 * @param deliveredAt the instant of the delivery being taken back, in epoch milliseconds
 */
function takeBackDelivery(times: Map<string, number[]>, key: string, deliveredAt: number) {
  const list = times.get(key);
  if (list === undefined || list.length === 0) return;
  const at = list.lastIndexOf(deliveredAt);
  list.splice(at === -1 ? list.length - 1 : at, 1);
}
/**
 * The causeKeys already escalated IN THEIR CURRENT RUN, and so not to be labelled again (#2462).
 *
 * Removing the escalation label is the act of clearing (`escalateStuck`), and the gate read it as nothing: the count
 * that tripped the breaker is still at the cap and the cause is still emitted, so the next tick labelled the row
 * again. Measured 2026-09-25: #2451, #2258 and #2223 were re-labelled 28 s, 27 s and 26 s after a person removed
 * the label. The state after removal is exactly the state before it, so the only thing that can tell the two
 * apart is a record that the first escalation happened.
 *
 * A RUN ENDS THE MARK. A `RESET` (`endedRuns`: the cause stopped being emitted) removes it, and so does any
 * ordinary delivery line after it -- a key at the cap is not delivered, so a delivery means the run began again.
 * A CHANGED causeKey is a different key and was never marked, which is the whole "until the cause changes" of it.
 * @param path the ledger's path
 * @param read how the file is read, the real reader by default
 */
export function escalatedKeys(path: string, read: (p: any, enc: any) => any = readFileSync): Set<string> {
  const escalated: Set<string> = new Set();
  const raw = readTextIfPresent(path, read);
  if (raw === null) return escalated;
  for (const line of raw.split("\n")) applyEscalationLine(escalated, line);
  return escalated;
}

function applyEscalationLine(escalated: Set<string>, line: string): void {
  const tab = line.trim().indexOf("\t");
  if (tab === -1) return;
  const key = ledgerKeyOf(line.trim().slice(tab + 1));
  if (key.startsWith(`${ESCALATED}\t`)) escalated.add(key.slice(ESCALATED.length + 1));
  else if (key.startsWith(`${RESET}\t`)) escalated.delete(key.slice(RESET.length + 1));
  else escalated.delete(key);
}

/**
 * The causeKeys whose RUN OF DELIVERIES HAS ENDED -- emitted on the previous tick, absent from this one.
 *
 * THE LEDGER RECORDS DELIVERIES, NOT EMISSIONS, AND THAT IS THE WHOLE DEFECT. `MAX_DELIVERIES` exists to
 * stop a cause that keeps coming back and going nowhere, and it counted every delivery a key ever had.
 * Measured 2026-09-18: `ceo/ready-row-unclaimed/1452` spent all six of its deliveries in the morning
 * while B4 genuinely blocked the row behind an open PR. That PR merged, the row became claimable, and
 * the cap kept it silent for NINE HOURS -- the queue's only actionable job, and nothing could offer it.
 *
 * A TIME WINDOW CANNOT FIX THIS, and that was the first thing tried. Those six deliveries span 2h10m,
 * because each one has to wait out the 20-minute liveness TTL; any window long enough for the cap to
 * trigger at all still contains them. The signal is not "how long ago" but "did the cause STOP being
 * true and start again" -- and a gap in DELIVERY looks identical to a gap in EMISSION from the ledger
 * alone. So the emitted set is written down each tick, and the difference is what ends a run.
 *
 * @param emitted this tick's causeKeys
 * @param path where the previous tick's set is remembered
 *
 * @param files how the previous set is read and the new one written, the real file calls by default
 * @param files.read the file reader
 * @param files.write the file writer
 * @returns the keys to mark RESET, in the order they were last seen
 */
export function endedRuns(emitted: string[], path: string, { read = readFileSync, write = writeFileSync }: { read?: typeof readFileSync; write?: typeof writeFileSync; } = {}): string[] {
  const previous = previousRunKeys(path, read);
  const now = new Set(emitted);
  mkdirSync(dirname(path), { recursive: true });
  write(path, `${emitted.join("\n")}\n`);
  return previous.filter((key) => !now.has(key));
}

function previousRunKeys(path: string, read: typeof readFileSync): string[] {
  const text = readTextIfPresent(path, read);
  return text === null ? [] : text.split("\n").map((line) => line.trim()).filter(Boolean);
}

/**
 * The file's text, or `null` when the file is absent, which every reader here takes as an empty ledger. Any other read error is thrown.
 * @param path the file's path
 * @param read how the file is read
 */
export function readTextIfPresent(path: string, read: (path: string, encoding: BufferEncoding) => unknown): string | null {
  try {
    return String(read(path, "utf8"));
  } catch (err) {
    if ((err as any)?.code === "ENOENT") return null;
    throw err;
  }
}
