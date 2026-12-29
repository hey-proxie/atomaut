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
  | Readonly<{ kind: "held"; head: string; jobList: readonly CiJob[]; hidden: readonly string[]; unacquired: readonly CiJob[]; view: WaitView | null; due: boolean }>;

/** The facts of a run that a judgement is made of: the run, the commit it ran at (`head`), its jobs (`jobList`), the failed and unacquired ones among them, the record kept of it, and the reruns made for its most tried unacquired job. */
export type Facts = Readonly<{ run: CiRun; head: string; jobList: readonly CiJob[]; failed: readonly CiJob[]; unacquired: readonly CiJob[]; record: UnacquiredRecord | undefined; tries: number }>;

/** A completed run: its attempt, when its last unacquired job ended, and the reruns made for its most tried one. */
export type AttemptEnd = Readonly<{ attempt: number; lastEnd: number; tries: number }>;
