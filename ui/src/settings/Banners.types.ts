import type { ReactNode } from "react";

import type { SettingsView } from "../api/types.ts";
import type { Outcome } from "./host-file/use-host-file.types.ts";

/** The props of the alert that lists the files the readers refused. */
export type ReadRefusalsProps = Readonly<{ refusals: SettingsView["refusals"] }>;

/** The props of the notes: the sentences to say, one line each. */
export type NotesProps = Readonly<{ notes: readonly string[] }>;

/** The buttons a banner offers, and whether they are busy: Restore previous, Read the file again. */
export type OutcomeActions = Readonly<{ busy: boolean; onRestore: () => void; onReadAgain: () => void }>;

/** The props of the outcome banner: the outcome of the last change, and the buttons it offers. */
export type OutcomeBannerProps = Readonly<{ outcome: Outcome | null; actions: OutcomeActions }>;

/** An outcome that saved the file. */
export type SavedOutcome = Extract<Outcome, { kind: "saved" }>;

/** An outcome that the readers refused. */
export type RefusedOutcome = Extract<Outcome, { kind: "refused" }>;

/** An outcome that failed. */
export type FailedOutcome = Extract<Outcome, { kind: "failed" }>;

/** The props of a success banner: its text, and the action it offers, if any. */
export type SuccessBannerProps = Readonly<{ children: ReactNode; action?: ReactNode }>;
