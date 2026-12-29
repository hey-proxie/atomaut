import type { TraceEvent } from "../../trace/store.ts";
import type { CodexUsage, SkippedLine, TranscriptRecord } from "./jsonl-records.types.ts";
import type { subjectOfSession } from "./session-subject.ts";

/** What a read leaves for the one that resumes after it. */
export type CodexCarry = { session: string | null; model: string | null; inputAt: number | null };

/** One model request's usage, as its usage record holds it: its response, its usage and the model and time it was made at. */
export type CodexRequest = { at: number; response: string; usage: CodexUsage; model: string | null; since: number | null; };

/** What reading a Codex session file is given: its text, or the part from a resume point, its path, the repository its rows belong to, and what the read before left. */
export type CodexSessionInput = { text: string; file: string; rowRepo: string; carry?: CodexCarry; };

/** What reading a Codex session file gave: its session, its events, how many lines were unreadable and which, out of how many, how many bytes were consumed and what the next read resumes from. */
export type CodexSessionRead = { session: string; events: TraceEvent[]; unreadable: number; consumed: number; carry: CodexCarry; skipped: SkippedLine[]; lines: number; };

/** A session file's path and the repository its rows belong to. */
export type CodexSource = { file: string; rowRepo: string };

/** The carry after a read, and the requests the read holds. */
export type CodexRequests = { carried: CodexCarry; requests: CodexRequest[] };

/** What turning requests into events is given: the file, the session's name and what the name says about its subject. */
export type TurnEventsInput = { file: string; named: string; subject: ReturnType<typeof subjectOfSession> };

/** A session record with the time it was stamped. */
export type CodexRecordAt = { record: TranscriptRecord; at: number };

/** A record that is one model request's usage, with the request's response id and usage. */
export type UsageRecord = TranscriptRecord & { payload: { response_id: string; usage: CodexUsage } };
