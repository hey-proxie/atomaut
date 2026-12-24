/**
 * The delivery ledger, read: each cause delivery in order, with a voided one taken back, and the text of a file that may not exist.
 */
import { readFileSync } from "node:fs";
import { ESCALATED, RESET, VOIDED, ledgerKeyOf } from "../seat-reset.ts";
import { NO_CLEAR_FIELD } from "../session-endings.ts";

/**
 * Every cause delivery on the ledger, oldest first, as `{ at, key, session }` -- with a VOIDED delivery taken back. The session is the
 * RECORDED RECIPIENT when there is one (a pool order's key names `engineers`), else the key's first segment: the addressee the delivery
 * went to, which is who a restart may have killed it for.
 * @param path the ledger file.
 * @param read the reader, `readFileSync` by default.
 */
export function readLedgerDeliveries(path: string, read: typeof readFileSync = readFileSync): { at: number; key: string; session: string; }[] {
  const raw = readTextOrNull(path, read);
  if (raw === null) return [];
  const kept: { at: number; key: string; session: string; }[] = [];
  for (const line of raw.split("\n")) {
    applyLedgerLine({ line, kept });
  }
  return kept;
}

function applyLedgerLine({ line, kept }: { line: string; kept: { at: number; key: string; session: string; }[]; }): void {
  const fields = line.trim().split("\t");
  const at = Number(fields[0]);
  const key = fields.length < 2 ? "" : ledgerKeyOf(fields.slice(1).join("\t"));
  if (!Number.isFinite(at) || !key) return;
  if (key.startsWith(`${VOIDED}\t`)) removeVoided(kept, key.slice(VOIDED.length + 1), Number(fields[3]));
  else if (!key.startsWith(`${RESET}\t`) && !key.startsWith(`${ESCALATED}\t`)) {
    const recipient = fields[2] !== undefined && fields[2] !== "" && fields[2] !== NO_CLEAR_FIELD ? fields[2] : null;
    kept.push({ at, key, session: recipient ?? key.split("/")[0] });
  }
}

/**
 * Take the VOIDED delivery (matched by key and time) out of a delivery list.
 * @param kept the delivery list the VOIDED one is taken out of.
 * @param key the key of the VOIDED delivery.
 * @param at the time of the VOIDED delivery.
 */
function removeVoided(kept: { at: number; key: string; }[], key: string, at: number) {
  const index = kept.map((d) => d.key === key && d.at === at).lastIndexOf(true);
  if (index !== -1) kept.splice(index, 1);
}

/**
 * A file's text, `null` when it does not exist -- and a THROW for any other failure: an unreadable file is not an empty one.
 * @param path the file to read.
 * @param read the reader, `readFileSync` by default.
 */
export function readTextOrNull(path: string, read: typeof readFileSync) {
  try {
    return String(read(path, "utf8"));
  } catch (err) {
    if ((err as any)?.code === "ENOENT") return null;
    throw err;
  }
}
