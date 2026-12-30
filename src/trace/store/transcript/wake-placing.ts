/**
 * The wakes of the settled records of a transcript, each paired with its line of the wake ledger and the row or pull request it names.
 */
import { sessionOf } from "../../../accounts/token-audit/transcript-turns.ts";
import { isWake, matchLedger } from "../../../readings/wakes-per-row.ts";
import { subjectOfSession } from "../../../ticket-mode/outcomes/session-subject.ts";
import type { TraceEvent } from "../event-types.ts";
import { subjectOf, subjectsOf } from "../subjects/cause-key.ts";
import type { PlacedWakeInput, PlaceWakesInput } from "./wake-placing.types.ts";

export function placeWakes({ settled, file, ledger, rowRepo, carried }: PlaceWakesInput) {
  const wakeRecords = settled.filter(({ record }) => isWake(record) && !Number.isNaN(Date.parse(record.timestamp ?? "")));
  const named = wakeRecords.map(({ record }) => sessionOf(String(record.message?.content))).find(Boolean) ?? null;
  const session = carried.session ?? named ?? `unnamed:${file.split("/").pop()}`;
  const wakes = wakeRecords.map(({ record }) => ({ at: Date.parse(record.timestamp ?? ""), bytes: Buffer.byteLength(String(record.message?.content)), session }));
  const free = ledger.filter((entry) => entry.session === session && carried.used.every((spent) => !(spent.at === entry.at && spent.key === entry.key)));
  const placings = matchLedger(wakes, free).wakes.map((wake) => placedWake(wake, { ledger, session, rowRepo }));
  return { named, session, placings, placed: placings.map(({ owner }) => owner) };
}

function placedWake(wake: ReturnType<typeof matchLedger>["wakes"][number], { ledger, session, rowRepo }: PlacedWakeInput) {
  const key = ledger.find((entry) => entry.session === session && entry.at === wake.typedAt && entry.cause === wake.cause)?.key ?? null;
  const named = subjectNamedBy(key, session, rowRepo);
  const id = `wake:${session}:${wake.at}`;
  const cause = wake.cause === "unknown" ? null : wake.cause;
  const owner = { at: wake.at, id, ...named, cause, causeKey: key };
  const event: TraceEvent = { id, kind: "wake", source: "wake-ledger", at: wake.at, session, ...named, cause, causeKey: key, wakeId: id, bytes: wake.bytes,
    deliveryLagMs: cause === null ? undefined : Math.max(0, wake.at - wake.typedAt) };
  return { owner, event, spentLines: key ? [{ at: wake.typedAt, key }] : [] };
}

function subjectNamedBy(key: string | null, session: string, rowRepository: string) {
  const subject = key ? subjectOf(key) : { row: null, pr: null, repo: null };
  const several: ReturnType<typeof subjectsOf> = key ? subjectsOf(key) : {};
  const isSessionOnlyCopy = subject.row === null && subject.pr === null && !several.rows && !several.prs;
  return isSessionOnlyCopy ? { ...subjectOfSession(session, rowRepository) } : { ...subject, ...several };
}
