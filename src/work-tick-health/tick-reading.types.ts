/** The wall and CPU of one phase of a tick, in milliseconds; the CPU is absent when it was not measured. */
export type PhaseTiming = { wallMs: number; cpuMs?: number };

/** The part of a `tick-cost` line the record reads. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the writer gives null when systemd gives no time (work-tick/unit-facts.ts), and a line read from the cost file may lack the key, which `isTimedLine` accepts.
export type CostLine = { at: number; wallMs: number; prestartMs?: number | null; cpuMs: { self: number; children: number }; phases: Record<string, PhaseTiming> };

/** One slow tick as the table shows it: `startedAt` is when the unit's process began, `wallMs` includes `ExecStartPre`. */
export type SlowTick = { startedAt: number; wallMs: number; cpuMs: number; phase: string; phaseWallMs: number; phaseCpuMs: number | null };

/** The record of one window: the ticks in it, their p50 and p95 wall, and the slow ones. */
export type TickRecord = { ticks: number; p50Ms: number | null; p95Ms: number | null; slow: SlowTick[] };

/** The inputs of `tickRecordOf`: the instant the window ends, the limit, and this tick's own cost line. */
export type TickRecordInput = { now: number; thresholdSeconds?: number; current?: CostLine; };

/** `tick-overran` wakes in the window by the case they were for: `slow` reads 0 once the slow case is recorded, `killed` is the one case that still wakes. */
export type OverranWakes = { slow: number; killed: number };

/** The window `overranWakesOf` reads the ledger over: the instant it ends, and how long it is. */
export type OverranWindow = { now: number; windowMs?: number; };

/** The two figures the chairman named (a11ign#928), over the record's window: the tick wall p50/p95 and `tick-overran` wakes per day. `wakes` is `null` when no ledger was read. */
export type TickHealth = { windowMs: number; ticks: number; p50Ms: number | null; p95Ms: number | null; slow: number; thresholdSeconds: number; wakes: OverranWakes | null };

/** The inputs of `tickHealthOf`: the cost file's text, the ledger's text or `null` when it was not read, and the window's end and limit. */
export type TickHealthInput = { costText: string; ledgerText: string | null; now: number; thresholdSeconds?: number; };
