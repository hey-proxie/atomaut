import type { PoolContext } from "../pool/pool-context.types.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import type { Entry, ResumeNote } from "../queue/queue-entries-and-outcomes.ts";
import type { Restart, RestartRead } from "./owed-runs.types.ts";
import type { OwedRun } from "./owed-runs.types.ts";

/** What one run's restart prompt runs over: the pool, the status this pass read, the restart and the owed runs, the listed run and the runs prompted so far. */
export type PromptOnePr = Readonly<{ ctx: PoolContext; status: ReadonlyMap<string, string>; read: RestartRead; listed: Entry; prompted: Set<string>; }>;

/** The run {@link lookAtRun} looks at, as the queue holds it now, with its place, the restart it is judged by and what it is owed. */
export type JudgedRun = Readonly<{ entry: Entry; place: RunPlace; restart: Restart; owed?: OwedRun }>;

/** What the at-a-prompt question runs over: the pool, the restart, the run, its place and the status this pass read for it. */
export type PromptAtPr = Readonly<{ ctx: PoolContext; restart: Restart; entry: Entry; place: RunPlace; seen: string | undefined; owedAt: number | undefined; }>;

/** What a restart does with a run now: it prompts it, it leaves it on its wait, it answered its resume menu, or it cannot tell yet (not at a prompt, or gone meanwhile). */
export type AtPrompt = "prompt" | "waits" | "menu" | "not-yet";

/** What the idle watch's checks on a run run over: the pool, the run, its folder and the status this pass read for it. */
export type WatchedRun = Readonly<{ ctx: PoolContext; entry: Entry; dir: string; seen: string }>;

/** What {@link resumeOrReseat} runs over: the pool, the run, its place and the note the resume records. */
export type ResumeOrReseatPr = Readonly<{ ctx: PoolContext; entry: Entry; place: RunPlace; note: ResumeNote }>;

/** What the lost-environment re-seat of the idle watch runs over: the pool, the run it watched, its place, the status this pass read and the pass's clock. */
export type ReseatPr = Readonly<{ ctx: PoolContext; current: Entry; place: RunPlace; seen: string; now: number; }>;

/** What the idle tail of the watch runs over: the pool, the run it watched, its place and the pass's clock. */
export type IdleTailPr = Readonly<{ ctx: PoolContext; current: Entry; place: RunPlace; now: number; }>;

/** What {@link isResumeOver} runs over: the pool's run, its folder, the status this pass read and the pass's clock. */
export type ResumeOverPr = Readonly<{ entry: Entry; dir: string; seen: string; now: number }>;

/** The folder of a run and the owed look it has, if any. */
export type RunFolderAndOwed = Readonly<{ dir: string; owed: OwedRun | undefined }>;

/** The given place and note of resuming a run. */
export type ResumeRunGiven = { place: RunPlace; note: ResumeNote };

/** A pane's screen text, read when it is asked for. */
export type ScreenRead = () => string | null | Promise<string | null>;

/** A fake herdr that answers a call with its text, as the test's fake is made. */
export type FakeHerdrRun = { run: (arguments_: string[]) => string };

/** An action run while a pane is read, as the test makes it. */
export type DuringReadAct = () => Promise<unknown>;
