/**
 * One gh ledger read from where its state says to, as records not yet keyed.
 */

import { readFileSync,statSync } from "node:fs";

import { parseLine } from "../../../gh-ledger/parse-ledger.ts";
import { callerScript } from "../../../gh-ledger/top-callers.ts";
import { fingerprint, HEAD_BYTES,planRead } from "../../ingest/ingest-state.ts";
import type { FileState } from "../../ingest/ingest-state.types.ts";
import type { TraceEvent } from "../../store.ts";
import { MS_PER_SECOND } from "../../trace-time.ts";
import type { LedgerCalls,LedgerRead, StateAfterRead } from "./ledger-read.types.ts";

/** A second's lines are read together or not at all: a line is written when its call finishes, and identical lines of one second are told apart by their order, which a read that ended between them would break. */
const SETTLE_MS = 2 * MS_PER_SECOND;

const ID_HASH_CHARS = 16;

const NEWLINE = 0x0a;

const NO_CARRY = { session: null, owner: null, lastAt: null, used: [] };

/**
 * Read one ledger from where the state says to; `null` when nothing is to be read. The file is read whole (it is bounded at 2 MiB) and parsed from the offset, up to the last whole line that is
 * older than `SETTLE_MS`: the lines after it are left for the next run and counted in `heldBack`. Past 2 MiB a ledger keeps only its newest half, so a call older than that is gone: the store must read it on
 * every run, not only when a report wants it. A trim reads as a shrink and the file is read again from byte 0, which is safe because a record's id is made of its line, not its position.
 * @param asked the ledger to read, and the state it was last read to
 * @param asked.file the ledger's path
 * @param asked.entry the state saved by the last read, if any
 * @param asked.now the current time, in milliseconds
 */
export function readLedger({ file, entry, now }: LedgerRead) {
  const stat = statSync(file);
  const bytes = readFileSync(file);
  const plan = planRead({ entry, stat: { size: bytes.length, mtimeMs: stat.mtimeMs }, now, headMatches: () => !entry || fingerprint(bytes.subarray(0, entry.headBytes)) === entry.headHash });
  if (plan.action === "skip") return null;
  const start = entry && plan.action === "resume" ? entry.offset : 0;
  const { settled, heldBack, settleAt } = holdBackUnsettled(wholeLinesFrom(bytes, start), now);
  const text = settled.map((line) => `${line}\n`).join("");
  const consumed = Buffer.byteLength(text);
  const next = stateAfterRead({ bytes, stat, entry, now, start, consumed, settleAt });
  return { text, next, heldBack, reread: plan.reason, bytes: consumed };
}

function wholeLinesFrom(bytes: Buffer, start: number): string[] {
  return bytes.subarray(start, bytes.lastIndexOf(NEWLINE) + 1).toString("utf8").split("\n").slice(0, -1);
}

function stateAfterRead({ bytes, stat, entry, now, start, consumed, settleAt }: StateAfterRead): FileState {
  const head = start === 0 ? bytes.subarray(0, Math.min(HEAD_BYTES, consumed)) : null;
  return {
    offset: start + consumed, size: bytes.length, mtimeMs: stat.mtimeMs, firstReadAt: entry?.firstReadAt ?? now, settleAt, carry: NO_CARRY,
    headBytes: head ? head.length : (entry?.headBytes ?? 0), headHash: head ? fingerprint(head) : (entry?.headHash ?? fingerprint(Buffer.alloc(0))),
  };
}

/**
 * Splits the lines into those settled and those held back. A quiet ledger is read again from `settleAt`, the time its newest held line settles.
 * @param lines the ledger's whole lines, oldest first
 * @param now the current time, in milliseconds
 */
function holdBackUnsettled(lines: string[], now: number) {
  let kept = lines.length;
  while (kept > 0 && timeOfLine(lines[kept - 1]) > now - SETTLE_MS) kept -= 1;
  const heldBack = lines.length - kept;
  const settleAt = heldBack > 0 ? timeOfLine(lines.at(-1) as string) + SETTLE_MS : null;
  return { settled: lines.slice(0, kept), heldBack, settleAt };
}

function timeOfLine(line: string) {
  return Date.parse(parseLine(line)?.time ?? "");
}

/**
 * The records of one read of a ledger's lines, not yet keyed, and how many lines were no call (a half line left by a trim or a crash is skipped as `parseLine` skips it, never guessed at). A
 * record's id is made of the line and of how many identical lines (one call, three times, one second) came before it, so three identical calls are three records and a line read again is the
 * record already held.
 * @param text the ledger's lines, read as one string, one call per line
 */
export function callsOfLedgerText(text: string): LedgerCalls {
  const seen: Map<string, number> = new Map();
  const calls: TraceEvent[] = [];
  let skipped = 0;
  const lines = text.split("\n").filter((each) => each !== "");
  for (const line of lines) {
    const entry = parseLine(line);
    if (entry === null) skipped += 1;
    else calls.push(callOf(entry, line, countOccurrence(seen, line)));
  }
  return { calls, skipped };
}

function countOccurrence(seen: Map<string, number>, line: string) {
  const before = seen.get(line) ?? 0;
  seen.set(line, before + 1);
  return before;
}

function callOf(entry: NonNullable<ReturnType<typeof parseLine>>, line: string, nth: number): TraceEvent {
  return {
    id: `gh-call:${fingerprint(Buffer.from(line)).slice(0, ID_HASH_CHARS)}:${nth}`, kind: "gh_call", source: "gh-ledger", at: Date.parse(entry.time), session: "gh-ledger", row: null, pr: null, repo: null,
    cause: null, causeKey: null, wakeId: null, account: entry.account, resource: entry.resource, cost: entry.cost ?? undefined, exit: entry.status, command: entry.command, workspace: entry.workspace,
    script: callerScript(entry.caller), ...(entry.sessionId && { sessionId: entry.sessionId }), keyedBy: "none",
  };
}
