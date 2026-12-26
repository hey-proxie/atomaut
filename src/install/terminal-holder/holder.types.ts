import type { Run } from "../service.ts";
import type { FakePortOptions, PortHost, ProcessFacts } from "./index.types.ts";

/** The unit about to run: its name, and the environment its text sets. */
export type HeldUnit = Readonly<{ id: string; environment: Readonly<Record<string, string>> }>;

/** The machine the unit runs on. */
export type Machine = Readonly<{ host: PortHost; uid: number; run: Run }>;

/** A process that is judged: its pid, and what is known of it. */
export type Target = Readonly<{ pid: number; facts: ProcessFacts }>;

/** What every judgement is made with: the unit's environment, this user, the unit's cgroup (`""` when it has none, null when systemd cannot say), and the machine's reads. */
export type Judging = Readonly<{ unit: HeldUnit; uid: number; cgroup: string | null; host: PortHost }>;

/** What the stand-in systemctl answers in a test: its exit status and what it prints. */
export type RunAnswer = Readonly<{ status: number; stdout: string }>;

/** One case of the test helper `free`: the stand-in machine's options, and what systemctl answers for the unit. */
export type FreeCase = FakePortOptions & Readonly<{ shown?: RunAnswer }>;
