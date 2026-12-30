/**
 * The types of `named-subject.ts`.
 */

import type { TraceEvent } from "../../store.ts";
import type { budgetedGh } from "../github-budget.ts";
import type { Gh } from "../github-events.types.ts";
import type { Named } from "./wake-subjects.types.ts";

/** What a run may take as read of GitHub's reading of a subject: `unchanged(path)` is true when the run got a 304 for it, `forget(path)` drops its validator. */
export type KeptValidators = { unchanged: (path: string) => boolean; forget: (path: string) => void; };

/** The subject and the row repository a path is made from. */
export type NamedPath = { subject: Named; rowRepo: string; };

/** The answer already in hand for one read, and the reader that makes every other read. */
export type ReplayOptions = { path: string; reply: unknown; gh: Gh; };

/** The inputs of reading one subject a wake names. */
export type NamedRead = { subject: Named; rowRepo: string; gh: Gh; filedRows: Set<number>; validators: KeptValidators; };

/** A subject a wake named that could not be read, with the reason. */
export type NamedFailure = { subject: string; message: string; };

/** The lists one subject's reading adds to, and the repository, reader and validators it is read with. */
export type NamedOutcome = { rowRepo: string; gh: ReturnType<typeof budgetedGh>; filedRows: Set<number>; validators: KeptValidators; events: TraceEvent[]; unread: string[]; failed: NamedFailure[]; };

/** The inputs of recording a subject's reading that threw. */
export type NamedFailureInput = { rowRepo: string; validators: KeptValidators; unread: string[]; failed: NamedFailure[]; };
