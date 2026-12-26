import type { readFileSync } from "node:fs";
import type { LineSink, LiveSessionsReader } from "../index.types.ts";

/** The sessions the ledgers say ended, each with the time (ms) it ended. */
export type EndedSessions = Map<string, number>;

/** Reads the sessions the ledgers say ended. */
export type EndedSessionsReader = () => EndedSessions;

/** The options of `withoutEndedAnswerSessions`, by name. */
export type EndedAnswerOptions = { agents?: LiveSessionsReader; ended?: EndedSessionsReader; say?: LineSink; };

/** A session label, as herdr lists it. */
export type LabelledSession = { label: string; };

/** The inputs of `endedSessionTest`: herdr's live labels and the ended-session reader. */
export type EndedTestInput = { agents: LiveSessionsReader; ended: EndedSessionsReader; };

/** Says whether a session has ended. */
export type SessionEndedTest = (session: string) => boolean;

/** The options of `endedSessionLabels`: the state directory and the file reader. */
export type EndedLedgerOptions = { dir?: string; read?: typeof readFileSync; };
