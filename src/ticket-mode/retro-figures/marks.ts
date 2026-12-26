/** Everything sections 2 to 5 count, each with when it happened and the run behind it. PURE. */
import type { SendBack } from "../paperwork/send-backs.types.ts";
import type { SpanRecord } from "../span-record/record.types.ts";
import { pullName, recordedWaits } from "./samples.ts";
import type { Mark, QueueRemoval, Sources } from "./figures.types.ts";
import type { RetroEvent } from "./record.types.ts";

export const NOT_SAID = "not said";
export const TEST_NOT_READ = "test not read";
export const FILE_NOT_RECORDED = "file not recorded";

const HOUR_MS = 3_600_000;

const WARNINGS: Readonly<Partial<Record<RetroEvent["kind"], string>>> = { "disk-search": "disk search", "command-stopped": "command stopped", "held-prompt": "held prompt" };

export function marksOf(sources: Sources): Mark[] {
  return [
    ...(sources.sendBacks ?? []).flatMap(sendBackMarks),
    ...removalMarks(sources.removals),
    ...warningMarks(sources.record?.events ?? []),
    ...stallMarks(sources.stalls ?? []),
    ...fileMarks(sources),
  ];
}

/** What `sendBack` counts as: a `held` record on a line of its own, since no reviewer sent it back. */
function sendBackMarks(sendBack: SendBack): Mark[] {
  const { kind, at, reason = NOT_SAID } = sendBack;
  const run = pullName(sendBack.url);
  if (kind === "held") return [{ section: "held", name: "held back for paperwork", at, run }];
  return [{ section: "sent-back", name: kind, at, run }, { section: "reason", name: reason, at, run }];
}

/** The `removals` by reason, and the tests of those for failed checks. PURE. */
const removalMarks = (removals: readonly QueueRemoval[]): Mark[] => removals.flatMap(removalMark);

function removalMark({ url, at, reason, test }: QueueRemoval): Mark[] {
  const run = pullName(url);
  const queued: Mark = { section: "queue", name: reason, at, run };
  return reason === "failed_checks" ? [queued, { section: "test", name: test === null ? TEST_NOT_READ : test, at, run }] : [queued];
}

const warningMarks = (events: readonly RetroEvent[]): Mark[] => events.flatMap(warningMark);

function warningMark({ kind, at, ticket }: RetroEvent): Mark[] {
  const name = WARNINGS[kind];
  return name === undefined ? [] : [{ section: "warning", name, at, run: ticket }];
}

/** Each stall the span `records` hold, ended or still open, at when it began. PURE. */
const stallMarks = (records: readonly SpanRecord[]): Mark[] => records.flatMap(({ spans, open }) =>
  [...spans, ...Object.values(open)].map(({ id, since }): Mark => ({ section: "warning", name: "stall", at: since, run: id })));

/** The hours of each wait on files of `sources`, under each file the two runs share. A wait from before the record is listed under the ticket that held it. PURE. */
function fileMarks(sources: Sources): Mark[] {
  const waited = (sources.record?.events ?? []).filter(({ kind }) => kind === "files-wait");
  const paths = new Map(waited.map((event) => [`${event.ticket}>${event.holder}>${event.at}`, event.paths ?? []]));
  return recordedWaits(sources.waitDays).filter(({ kind }) => kind === "files").flatMap(({ key, on, since, seen }) => {
    const shared = paths.get(`${key}>${on}>${since}`) ?? [];
    const names = shared.length === 0 ? [`${FILE_NOT_RECORDED} (held by ${on})`] : shared;
    return names.map((name): Mark => ({ section: "file", name, at: seen, run: key, hours: (seen - since) / HOUR_MS }));
  });
}
