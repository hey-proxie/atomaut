// @ts-check
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

/** The log's file name, beside `wake-deferred`. */
export const DEFERRAL_LOG_FILE = "wake-deferral-log";

/**
 * A deferral that ended. `endMs` is the tick that noticed the end, at most one tick late, because the gate has no clock between ticks. `delivered` means the ledger holds the key at or after the start; `gone` means it left `wake-deferred` with no delivery (the order stopped being true).
 */
export type EndedDeferral = { key: string, startMs: number, endMs: number, how: "delivered" | "gone" };

/**
 * The text for these spans: one tab-separated line each, ending in a newline.
 * @param ended the spans to write
 */
export const deferralLogText = (ended: EndedDeferral[]): string => ended.map(({ key, startMs, endMs, how }) => `${key}\t${startMs}\t${endMs}\t${how}\n`).join("");

/**
 * Append the spans that ended this tick, each once: a key still deferred yields nothing, and the next tick finds it in neither reading. `wake-deferred` drops a key once it is delivered, so this log is the only record of how long a wait was. Called BEFORE `wake-deferred` is rewritten: a run killed between the two leaves the old file, so the next tick finds the same ending and appends it again (the store keys a span by its key and start, so a repeated line is one event), where the other order would lose the span for good. Spans that ended before the first tick to run this are not here and cannot be.
 * @param options the two readings, the ledger's deliveries and the tick's time
 * @param options.logPath the log file to append to
 * @param options.previous each key's first-deferred ms in the earlier reading of `wake-deferred`
 * @param options.current each key's first-deferred ms in the later reading
 * @param options.deliveries the ledger's deliveries, read only when a span ended
 * @param options.now the tick's time in ms, the end of every span it ends
 * @param options.append the function that writes the text, appendFileSync by default
 */
export function recordEndedDeferrals({ logPath, previous, current, deliveries, now, append = appendFileSync }: { logPath: string; previous: Map<string, number>; current: Map<string, number>; deliveries: () => { at: number; key: string; }[]; now: number; append?: typeof appendFileSync; }): EndedDeferral[] {
  const ended = endedDeferrals({ previous, current, deliveries, now });
  if (ended.length === 0) return ended;
  mkdirSync(dirname(logPath), { recursive: true });
  append(logPath, deferralLogText(ended));
  return ended;
}

/**
 * The deferrals that ended between two readings of `wake-deferred`. PURE. `deliveries` is a thunk because the ledger is read only when something ended, which the quiet tick's common case never does.
 * @param readings the two readings of `wake-deferred` and what this tick read
 * @param readings.previous each key's first-deferred ms in the earlier reading
 * @param readings.current each key's first-deferred ms in the later reading
 * @param readings.deliveries the ledger's deliveries, read only when something ended
 * @param readings.now the tick's time in ms, the end of every span it ends
 */
export function endedDeferrals({ previous, current, deliveries, now }: { previous: Map<string, number>; current: Map<string, number>; deliveries: () => { at: number; key: string; }[]; now: number; }): EndedDeferral[] {
  const ended = [...previous].filter(([key]) => !current.has(key));
  if (ended.length === 0) return [];
  const delivered = deliveries();
  return ended.map(([key, startMs]) => ({ key, startMs, endMs: now, how: delivered.some((delivery) => delivery.key === key && delivery.at >= startMs) ? ("delivered" as const) : ("gone" as const) }));
}

/**
 * The log's lines. A line that does not parse THROWS, as `readDeferralHistory` does: a span read wrong is a wait drawn wrong, and a skipped line would be a wait that never happened.
 * @param text the log's whole content
 * @param source the file the text came from, for the error message
 */
export function parseDeferralLog(text: string, source: string = DEFERRAL_LOG_FILE): EndedDeferral[] {
  return text.split("\n").filter((line) => line.trim() !== "").map((line) => {
    const [key, start, end, how, ...extra] = line.split("\t");
    const isMalformedLine = !key || !/^\d+$/.test(start ?? "") || !/^\d+$/.test(end ?? "") || (how !== "delivered" && how !== "gone") || extra.length > 0 || Number(end) < Number(start);
    if (isMalformedLine) {
      throw new Error(`${source} has a line that is not "<causeKey>\\t<startMs>\\t<endMs>\\t<delivered|gone>": ${line.slice(0, 120)}`);
    }
    return { key, startMs: Number(start), endMs: Number(end), how };
  });
}
