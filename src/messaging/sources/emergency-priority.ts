import { EMERGENCY_PRIORITY_USED_KIND, parseFailureLedger } from "../../failures/failure-ledger.ts";
import { observe } from "./stall.ts";

/**
 * Each use is told once, because its key is the row and incident and the core dedupes by key. A use that came back after a refused send is offered again, which is the safe way to be wrong.
 */
export const EMERGENCY_PRIORITY_KEY_PREFIX = "watch:emergency-priority:";
/** A line older than a day is history, not news: a messaging ledger that was emptied must not re-announce a week of uses. */
const A_DAY_MS = 24 * 60 * 60_000;
const USED_REF = /^(?<repo>[\w.-]+\/[\w.-]+)#(?<number>\d+):(?<incident>.+)$/;
const REASON_LINE = /^Emergency-reason:[ \t]*(\S.*?)[ \t]*$/m;

export type EmergencyUse = { repo: string; number: number; incident: string; at: number; };

/**
 * `ceo`'s one line, or the sentence that says there was none: the chairman is told the label was used either way.
 * @param body the row's text, which may carry an `Emergency-reason:` line
 */
const reasonOf = (body: string): string => REASON_LINE.exec(body)?.[1] ?? "none given on the row";

/**
 * One event per use in the last day. `readLedger` returns the failure ledger's text (`null` when the file is absent: nothing was ever used); `readRow` the row as the tracker gives it,
 * whose `body` carries the reason. Neither is asked for a use that is already past the day.
 * The gate decides whether a label counts (its setter, and an open org-blocking incident) and writes one `emergency-priority-used` line per row and incident; this only reads those lines, so a use the gate refused is never announced and an announcement cannot outrun the verdict.
 * A row that cannot be read is `cannot-ask`, never an announcement without the reason and never silence.
 * @param options the readers, the clock and the log this reads through
 * @param options.readLedger the failure ledger's text, or `null` when the file is absent
 * @param options.readRow the row as the tracker gives it, whose `body` carries the reason
 * @param options.now the clock, in milliseconds
 * @param options.log where a line of progress goes
 */
export async function observeEmergencyUses({ readLedger, readRow, now, log = () => {} }: {
  readLedger: () => string | null; readRow: (query: { repo: string; number: number; }) => Promise<Record<string, any>> | Record<string, any>; now: () => number; log?: (line: string) => void;
}): Promise<{ events: Record<string, unknown>[]; cannotAsk: { source: string; reason: string; }[]; }> {
  const ledger = await observe("emergency-priority", () => usesOfTheLastDay(readLedger, now), log);
  const parts = await Promise.all((ledger.events as unknown as EmergencyUse[]).map((use) => observe(
    `${EMERGENCY_PRIORITY_KEY_PREFIX}${use.repo}#${use.number}`,
    () => announceUse(use, readRow),
    log,
  )));
  return { events: parts.flatMap((part) => part.events), cannotAsk: [...ledger.cannotAsk, ...parts.flatMap((part) => part.cannotAsk)] };
}

function usesOfTheLastDay(readLedger: () => string | null, now: () => number) {
  const text = readLedger();
  return text === null ? [] : usesIn(text).filter(({ at }) => now() - at < A_DAY_MS).map((use) => ({ ...use }));
}

async function announceUse(use: EmergencyUse, readRow: Parameters<typeof observeEmergencyUses>[0]["readRow"]) {
  const row = await readRow({ repo: use.repo, number: use.number });
  return [{
    key: `${EMERGENCY_PRIORITY_KEY_PREFIX}${use.repo}#${use.number}:${use.incident}`, kind: "watch", severity: "warning", firstSeenAt: use.at,
    text: `Emergency priority used on ${use.repo}#${use.number}: it is ordered ahead of every other row, the chairman's included, while ${use.incident} is open. ceo's reason: ${reasonOf(String(row?.body ?? ""))}`,
    links: [`https://github.com/${use.repo}/issues/${use.number}`], resolved: false, state: "used",
  }];
}

/**
 * The uses the failure ledger holds, oldest first. A line of another class, and a ref this does not recognise, is not a use.
 * @param ledgerText the failure ledger's text
 */
export function usesIn(ledgerText: string): EmergencyUse[] {
  return parseFailureLedger(ledgerText).filter((entry) => entry.classKey === EMERGENCY_PRIORITY_USED_KIND).flatMap(({ ref, at }) => {
    const found = USED_REF.exec(ref)?.groups;
    return found === undefined ? [] : [{ repo: found.repo, number: Number(found.number), incident: found.incident, at }];
  }).sort((a, b) => a.at - b.at);
}
