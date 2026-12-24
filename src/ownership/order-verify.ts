// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: order:verify -- is the order I was sent one the gate typed? Checks a wake:<session>:<epoch ms> id against the wake ledger.
import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { decisionSwitchesPath, readSwitches, type DecisionUse } from "../decisions/decision-provider.ts";
import { HOME_SETTINGS } from "../project/project-config.ts";
import { FAILURE_LEDGER_FILE, recordFailures } from "../failures/failure-ledger.ts";
import { stateEntryPath } from "../host/host-config.ts";
import { processState, printDiagnostic } from "../routes/triage-provider.ts";

/**
 * Verifying records nothing: it reads the wake ledger the tick already writes. This module must not import `wake.ts`, which pulls in the whole tick, so its test writes lines with the real `ledgerLine` instead.
 * PURE: the ledger's text comes in as an argument, and only `repeatedOrdersTick` reads the real switch and ledger.
 */

export type Delivery = { at: number, key: string, session: string | undefined };

export type Verdict =
  | { verified: true, session: string, at: number, causeKey: string }
  | { verified: false, reason: string };

export type RepeatedOrder = { session: string, causeKey: string, deliveredAt: number[] };

const ORDER_ID = /^wake:(.+):(\d+)$/;
const MARKERS = new Set(["RESET", "ESCALATED", "VOIDED"]);

/** The decision switch that turns the repeat detector on. Off by default: an absent `.agent-org/decisions.json` turns every use off. */
export const ORDERS_VERIFIABLE_USE: DecisionUse = "orders-verifiable";

/** The failure-ledger class a repeat is filed under: one entry per (holder, causeKey). */
export const ORDER_REPEATED_CLASS = "order-repeated";

export type GateOrder = { session: string, causeKey: string, cause: string, subject: string, prompt: string };

/**
 * The gate's entry point: the real switch and the real wake ledger, read once per tick.
 * @param now the time of this tick, in epoch ms
 */
export function repeatedOrdersTick(now: number = Date.now()): GateOrder[] {
  const switches = readSwitches(decisionSwitchesPath(HOME_SETTINGS), { diagnostic: printDiagnostic, state: processState, read: readFileSync });
  return repeatedOrdersNow({ ledgerPath: stateEntryPath("wake-ledger"), switches, now });
}

/**
 * The gate's tick for the detector. Each repeat is filed in the failure ledger under its (holder, causeKey) pair, and the first filing wakes `orchestrator` with the order the holder ignored. A pair already logged is skipped, so a later tick does not wake `orchestrator` again.
 * @param options the tick's inputs, as one object
 * @param options.ledgerPath the path of the wake ledger
 * @param options.switches the decision switches read for this tick
 * @param options.now the time of this tick, in epoch ms
 * @param options.read reads the ledger's text, from the file by default
 * @param options.record files a repeat in the failure ledger, `recordFailures` by default
 */
export function repeatedOrdersNow({ ledgerPath, switches, now, read = (path) => readFileSync(path, "utf8"), record = recordFailures }: {
  ledgerPath: string, switches: Partial<Record<DecisionUse, boolean>>, now: number,
  read?: (path: string) => string, record?: typeof recordFailures,
}): GateOrder[] {
  if (switches[ORDERS_VERIFIABLE_USE] !== true) return [];
  const logPath = join(dirname(ledgerPath), FAILURE_LEDGER_FILE);
  return repeatedOrdersIn(read(ledgerPath)).flatMap((repeat) => {
    const { skipped, refused } = record({ logPath, events: [{ classKey: ORDER_REPEATED_CLASS, ref: `${repeat.session}/${repeat.causeKey}` }], now });
    if (skipped > 0 || refused !== null) return [];
    return [repeatWakeOrder(repeat)];
  });
}

function repeatWakeOrder({ session, causeKey, deliveredAt }: RepeatedOrder): GateOrder {
  return {
    session: "orchestrator",
    causeKey: `orchestrator/${ORDER_REPEATED_CLASS}/${session}/${causeKey}`,
    cause: ORDER_REPEATED_CLASS,
    subject: session,
    prompt: `${session} was delivered the same order (${causeKey}) ${deliveredAt.length} times and its head did not move, so it ignored it. `
      + "Read its row and the order, then wake it or record why it is not acting on it (`atomaut worker:state blocked <row> <reason>`).",
  };
}

/**
 * An order delivered TWICE to the same holder under the same causeKey, which is an order it ignored. A PR order's causeKey ends in
 * the head it was made for (`<owner>/pr-merge-conflict/<ref>/<head8>`), so an unchanged key IS an unchanged head, and a head that
 * moved takes a new key and is not a repeat. A key with no head is the same order again, which is what the check is for.
 * @param raw the wake ledger's text
 */
export function repeatedOrdersIn(raw: string): RepeatedOrder[] {
  const groups = new Map<string, RepeatedOrder>();
  for (const { at, key, session } of deliveriesIn(raw)) {
    if (session === undefined) continue;
    addDeliveryToGroup(groups, { at, key, session });
  }
  return [...groups.values()].filter((group) => group.deliveredAt.length >= 2);
}

function addDeliveryToGroup(groups: Map<string, RepeatedOrder>, { at, key, session }: { at: number, key: string, session: string }): void {
  const group = groups.get(`${session}\t${key}`) ?? { session, causeKey: key, deliveredAt: [] };
  group.deliveredAt.push(at);
  groups.set(`${session}\t${key}`, group);
}

/**
 * The ledger's real deliveries. A marker line is not one, and a delivery a restart VOIDED does not count: a VOIDED line names the
 * delivery it takes back by its causeKey and its own epoch ms (`<epochMs>\tVOIDED\t<causeKey>\t<deliveredAt>`).
 * @param raw the wake ledger's text
 */
export function deliveriesIn(raw: string): Delivery[] {
  const lines = raw.split("\n").filter((line) => /^\d+\t/.test(line)).map((line) => line.split("\t"));
  const voided = new Set(lines.filter((fields) => fields[1] === "VOIDED").map((fields) => `${fields[2]}\t${fields[3]}`));
  return lines
    .filter((fields) => !MARKERS.has(fields[1] ?? "") && !voided.has(`${fields[1]}\t${fields[0]}`))
    .map((fields) => ({ at: Number(fields[0]), key: fields[1] ?? "", session: fields[2] || undefined }));
}

/**
 * `atomaut order:verify <id>`: exit 0 when the gate's ledger holds that delivery, 1 when it does not, 2 when the ledger cannot be read.
 * @param argv the arguments after the script's name, the order id first
 * @param read reads the wake ledger's text from a path
 */
export function main(argv: string[] = process.argv.slice(2), read: (path: string) => string = (path) => readFileSync(path, "utf8")): number {
  const [id] = argv;
  if (id === undefined) {
    process.stderr.write("usage: atomaut order:verify wake:<session>:<epoch ms>\n");
    return 1;
  }
  const verdict = verifyOrder(read(stateEntryPath("wake-ledger")), id);
  return reportVerdict(id, verdict);
}

function reportVerdict(id: string, verdict: Verdict): number {
  if (!verdict.verified) {
    process.stdout.write(`NOT VERIFIED ${id}: ${verdict.reason}\n`);
    return 1;
  }
  process.stdout.write(`verified ${id}: delivered to ${verdict.session} at ${new Date(verdict.at).toISOString()} under ${verdict.causeKey}\n`);
  return 0;
}

/**
 * Whether `id` is a delivery the gate's ledger records: the same recipient and the same epoch ms.
 * @param raw the wake ledger's text
 * @param id the order id, `wake:<session>:<epoch ms>`
 */
export function verifyOrder(raw: string, id: string): Verdict {
  const match = ORDER_ID.exec(id);
  if (match === null) return { verified: false, reason: "not an order id: expected wake:<session>:<epoch ms>" };
  const [, session, at] = match;
  const delivery = deliveriesIn(raw).find((d) => d.session === session && d.at === Number(at));
  if (delivery === undefined) return { verified: false, reason: "no delivery with that id in the wake ledger" };
  return { verified: true, session, at: delivery.at, causeKey: delivery.key };
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  try {
    process.exit(main());
  } catch (err) {
    process.stderr.write(`order:verify failed: ${String((err as Error)?.message ?? err)}\n`);
    process.exit(2);
  }
}
