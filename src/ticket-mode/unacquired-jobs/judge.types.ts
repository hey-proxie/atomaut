import type { CiJob, CiRun } from "../../plugins/contracts/code-host.ts";
import type { UnacquiredRecord, WaitView } from "./store.types.ts";

/**
 * What a run is: `none` of this; unacquired jobs `beside-real` failures, which go the usual way; `unsaid`, where the host cannot yet say; or `held` for the board at its commit (`head`), which is `due` when a rerun is owed now.
 * `hidden` names the jobs no worker is told of.
 */
export type Judgement =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "beside-real"; hidden: readonly string[] }>
  | Readonly<{ kind: "unsaid"; hidden: readonly string[] }>
  | Readonly<{ kind: "held"; head: string; hidden: readonly string[]; unacquired: readonly CiJob[]; view: WaitView | null; due: boolean }>;

/** The facts of a run that a judgement is made of: the run, the commit it ran at (`head`), its failed and unacquired jobs, and the record kept of it. */
export type Facts = Readonly<{ run: CiRun; head: string; failed: readonly CiJob[]; unacquired: readonly CiJob[]; record: UnacquiredRecord | undefined }>;
