import type { Start } from "./hold-ceiling.ts";
import type { SlotLooks } from "./suite-slot-looks.ts";
import type { SlotLease } from "./parked-lease.types.ts";
import type { ChildProcess } from "node:child_process";
import type { CeilingEnd } from "./hold-ceiling.types.ts";
import type { Interrupts } from "./suite-slot-interrupts.ts";
import type { StopHanding } from "./suite-slot-interrupts.types.ts";
import type { EndOnSignal } from "./suite-slot-end.ts";
import type { TextWriter, Clock } from "./index.types.ts";
import type { WaitReport } from "./suite-slot-wait-report.types.ts";

/** The options of a run under a slot: the command and its arguments, its environment and folder, its label, and the seams a test gives. */
export type RunUnderSlotOptions = { command: string; args?: string[]; env?: Record<string, string | undefined>; cwd?: string; label?: string; slots?: number; dir?: string; write?: TextWriter; output?: "inherit" | "ignore"; now?: Clock; sleep?: (ms: number) => Promise<void>; pollMs?: number; reportMs?: number; maxHoldMs?: number; idleMs?: number; graceMs?: number; start?: Start; };

/** The options a waiting run is set up with: its command, environment, folder, label and the slots and seams it waits with. */
export type WaitSetup = { command: string; args: string[]; env: Record<string, string | undefined>; dir?: string; label?: string; slots: number; write: TextWriter; reportMs: number; now: Clock };

/** A wait that is set up: the folder of the slots it waits in, the label it is named by, and its report. */
export type PreparedWait = { slotDir: string; named: string; wait: WaitReport };

/** A run's wait for a slot, and the lease it runs under. */
export type Waited = Readonly<{ wait: WaitReport; lease: SlotLease | null; looks: SlotLooks }>;

/** The work a run does while it listens for the signals that end it: given the listener, it answers the run's status. */
export type SlotWork = (interrupts: Interrupts) => Promise<number>;

/** The tools a slot run is started with: the paths of `flock`, `nice` and `ionice`. */
export type SlotTools = { flock: string; nice: string; ionice: string; };

/** What a wait for the slots is made of: the tools, the folder, the command and its name, the seams a test gives, and the report of the wait. */
export type SlotTries = Readonly<{ tools: SlotTools; slotDir: string; slots: number; command: string; args: string[]; named: string; env: Record<string, string | undefined>; cwd?: string; output: "inherit" | "ignore"; write: TextWriter; now: Clock; sleep: (ms: number) => Promise<void>; pollMs: number; maxHoldMs: number; idleMs: number; graceMs: number; wait: WaitReport; interrupts: Interrupts; start: Start; lease: SlotLease | null; looks: SlotLooks }>;

/** Called once a command has started in a slot with its process id, and answers what is called when it has closed. */
export type OnStart = (pid: number) => CeilingEnd;

/** The options of a command that is run with its output and environment, and no slot. */
export type RunAsIsOptions = { command: string; args: string[]; env: Record<string, string | undefined>; cwd?: string; output: "inherit" | "ignore"; };

/** The record of a run that waited for a slot: the folder, the slot, the wait and the command, and where a failure to record it is said. */
export type RecordWaitOptions = { slotDir: string; index: number; waited: number; label: string; cwd?: string; at: number; write: TextWriter; };

/** The outcome of one try at a slot: not held, or held and ended with `status`. */
export type TryOutcome = { held: false; } | { held: true; status: number; };

/** One try at a slot: its number, the tools, the folder, the command and its name, the seams a test gives, and what is called when it starts. */
export type TryOnceOptions = {
  index: number; tools: SlotTools; dir: string; command: string; args: string[]; label: string; since: number;
  env: Record<string, string | undefined>; cwd?: string; output: "inherit" | "ignore"; onStart: OnStart; interrupts: Interrupts; write: TextWriter; start: Start; lease: SlotLease | null;
};

/** A try at a slot, as the holder of the slot starts it: its lock file, when it began, its label, tools, command, environment, number, and how it is settled. */
export type SlotAttempt = Readonly<{ lockFile: string; since: number; label: string; tools: SlotTools; command: string; args: string[]; env: Record<string, string | undefined>; index: number; cwd?: string; output: "inherit" | "ignore"; onStart: OnStart; interrupts: Interrupts; write: TextWriter; start: Start; lease: SlotLease | null; settle: (outcome: TryOutcome) => void; fail: (cause: unknown) => void }>;

/** The run a holder has started, once it has said it is started: the function that answers whether it was ended at the ceiling. */
export type StartedHolder = { close?: CeilingEnd };

/** A holder that has been spawned, with the run it started. */
export type SpawnedHolder = { child: ChildProcess; started: StartedHolder };

/** How a holder closed: the attempt, the run it started, what ends it when it is signalled, the stop of the listener, and the exit code and signal. */
export type CloseHolderInput = { attempt: SlotAttempt; started: StartedHolder; ending: EndOnSignal; stopListening: StopHanding; code: number | null; signal: NodeJS.Signals | null };

/** How a command in a slot closed: its own `status`, the signal that ended its run when one did, and whether it was ended at the ceiling. */
export type Closing = Readonly<{ status: number; signalled: NodeJS.Signals | null; overran: boolean }>;
