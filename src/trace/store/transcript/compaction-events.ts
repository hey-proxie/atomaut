/**
 * The compaction events of a read of a transcript.
 */
import type { TraceEvent } from "../event-types.ts";
import { NO_USAGE_RECORD } from "../event-types.ts";
import { listedBy } from "../turn-reading.ts";
import type { CompactionsInput } from "./compaction-events.types.ts";

/**
 * One event per compaction summary record. THE TRANSCRIPT HOLDS NO USAGE FOR THE CALL THAT WROTE IT (a11ign/agent-org#478, measured: 0 of 1,351 compactions have a record with
 * `usage` between `compact_boundary`'s start and the summary, and the summary is a `user` record), so the event is born `unmeasured`; `measureCompactions` fills it from Claude
 * Code's own `api_request` when the exporter saw the call. `transcript` is the id that request names as its `session.id`.
 * @param args the read's records that may be compaction summaries, and the session, wake and transcript they belong to, as one object
 * @param args.records the read's records that may be compaction summaries, with their positions and times
 * @param args.session the session the compactions belong to
 * @param args.owner the wake in force at a given time
 * @param args.transcript the id of the transcript the compactions were read from
 */
export function compactionsOf({ records, session, owner, transcript }: CompactionsInput): TraceEvent[] {
  return records.filter(({ record }) => record?.isCompactSummary === true && !Number.isNaN(Date.parse(record.timestamp ?? ""))).map(({ at }) => {
    const own = owner(at);
    return { id: `compaction:${session}:${at}`, kind: "compaction", source: "transcript", at, session, row: own.row, pr: own.pr, repo: own.repo, ...listedBy(own),
      cause: own.cause, causeKey: own.causeKey, wakeId: own.id, transcript, costUsd: undefined, unmeasured: NO_USAGE_RECORD };
  });
}
