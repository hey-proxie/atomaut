/**
 * One transcript read from where its state says to, and what its state becomes.
 */

import { eventsOfCodexSession } from "../../../ticket-mode/outcomes/codex-turns.ts";
import { eventsOfTranscript } from "../../store.ts";
import { fingerprint, HEAD_BYTES,planRead } from "../ingest-state.ts";
import type { Carry, FileState } from "../ingest-state.types.ts";
import type { ByteMeter} from "./byte-range.ts";
import { readRange } from "./byte-range.ts";
import type { TranscriptPass, TranscriptPassPlan, TranscriptPassResult, TranscriptRead, TranscriptReader, TranscriptReadFrom, TranscriptStateReading } from "./transcript-read.types.ts";

/** The two kinds of session file, and how each is read: a Codex session has no wake, no ledger line and no message held back. */
export const READERS = {
  claude: ({ text, file, ledger, rowRepo, carry, now }: Parameters<typeof eventsOfTranscript>[0]) => eventsOfTranscript({ text, file, ledger, rowRepo, carry, now }),
  codex: ({ text, file, rowRepo, carry }: Parameters<typeof eventsOfCodexSession>[0]) => ({ ...eventsOfCodexSession({ text, file, rowRepo, carry }), held: 0, settleAt: null, namedLate: false }),
};

/**
 * Read one transcript from where the state says to, and say what the state becomes: `null` when nothing is to be read. A transcript the state cannot be trusted for
 * is read from byte 0 and `reread` says why.
 * A transcript the state cannot be trusted for is read again from byte 0, and the session its order names after some of its turns is read from byte 0 too.
 * @param asked the transcript, the state it is read from, and the wake ledger
 * @param asked.file the transcript's path
 * @param asked.kind whether it is a Claude Code or a Codex session
 * @param asked.stat its size and modification time
 * @param asked.entry what the state holds for it, or undefined
 * @param asked.ledger the entries of the wake ledger
 * @param asked.rowRepo the repository of the rows, as owner/name
 * @param asked.now the time of the run
 * @param meter the counter that the bytes read are added to
 */
export function readTranscript({ file, kind, stat, entry, ledger, rowRepo, now }: TranscriptRead, meter: ByteMeter) {
  const isHeadMatching = () => !entry || fingerprint(readRange({ file, start: 0, end: entry.headBytes, meter })) === entry.headHash;
  const plan = planRead({ entry, stat, now, headMatches: isHeadMatching });
  if (plan.action === "skip") return null;
  const readFrom = (start: number, carry?: Carry) => readTranscriptFrom({ file, kind, size: stat.size, start, carry, ledger, rowRepo, now, meter });
  const { pass, reread } = readPassOf({ plan, entry, readFrom });
  const { bytes, start, result } = pass;
  return { result, reread: reread ? `${file}: ${reread}` : null, next: stateAfterTranscript({ entry, stat, now, result, bytes, start }) };
}

/**
 * The pass that reads a transcript: from the state's offset, or from byte 0 again when its session was named by an order after turns it had already read.
 * @param reading the plan, the state it was made from, and the reader of a pass
 * @param reading.plan what the plan says to read
 * @param reading.entry what the state holds for the transcript, or undefined
 * @param reading.readFrom the reader of a pass from a byte, with its carry
 */
function readPassOf({ plan, entry, readFrom }: TranscriptPassPlan): TranscriptPassResult {
  const first = entry && plan.action === "resume" ? readFrom(entry.offset, entry.carry) : readFrom(0);
  if (!first.result.namedLate) return { pass: first, reread: plan.reason };
  return { pass: readFrom(0), reread: "its session was named by an order after turns it had already read" };
}

/**
 * Reads the bytes of a transcript from `start` to its size, and parses them.
 * @param reading the transcript, where to start, its carry, and the reader
 * @param reading.file the transcript's path
 * @param reading.kind whether it is a Claude Code or a Codex session
 * @param reading.size its size in bytes
 * @param reading.start the byte to start from
 * @param reading.carry what the state carries into the read, or left out for a read from byte 0
 * @param reading.ledger the entries of the wake ledger
 * @param reading.rowRepo the repository of the rows, as owner/name
 * @param reading.now the time of the run
 * @param reading.meter the counter that the bytes read are added to
 */
function readTranscriptFrom({ file, kind, size, start, carry, ledger, rowRepo, now, meter }: TranscriptReadFrom): TranscriptPass {
  const bytes = readRange({ file, start, end: size, meter });
  return { bytes, start, result: (READERS[kind] as TranscriptReader)({ text: bytes.toString("utf8"), file, ledger, rowRepo, carry, now }) };
}

/**
 * The state a transcript is left in once a pass has read it.
 * @param left the state the pass began from, the file's stat, and the pass
 * @param left.entry what the state held for the transcript, or undefined
 * @param left.stat the transcript's size and modification time
 * @param left.now the time of the run
 * @param left.result what the pass parsed
 * @param left.bytes the bytes the pass read
 * @param left.start the byte the pass started at
 */
function stateAfterTranscript({ entry, stat, now, result, bytes, start }: TranscriptStateReading): FileState {
  const head = start === 0 ? bytes.subarray(0, Math.min(HEAD_BYTES, result.consumed)) : null;
  return {
    offset: start + result.consumed, size: stat.size, mtimeMs: stat.mtimeMs, firstReadAt: entry?.firstReadAt ?? now, settleAt: result.settleAt, carry: result.carry,
    headBytes: head ? head.length : (entry?.headBytes ?? 0), headHash: head ? fingerprint(head) : (entry?.headHash ?? fingerprint(Buffer.alloc(0))),
  } as FileState;
}
