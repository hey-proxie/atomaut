import { readFileSync } from "node:fs";
import { stateEntryPath } from "../host/host-config.ts";
import type { Delivery, PathReader, Verdict } from "./order-verify.types.ts";

/**
 * Verifying records nothing: it reads the wake ledger the tick already writes. This module must not import `wake.ts`, which pulls in the whole tick, so its test writes lines with the real `ledgerLine` instead.
 * PURE: the ledger's text comes in as an argument, and only `repeatedOrdersTick` reads the real switch and ledger.
 */

const ORDER_ID = /^wake:(.+):(\d+)$/;
const MARKERS = new Set(["RESET", "ESCALATED", "VOIDED"]);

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
export function main(argv: string[] = process.argv.slice(2), read: PathReader = (path) => readFileSync(path, "utf8")): number {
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
