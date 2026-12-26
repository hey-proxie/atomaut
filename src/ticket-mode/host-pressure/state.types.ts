import type { OwnResource } from "../board-load/share.types.ts";
import type { Resource } from "./sample.types.ts";
import type { HostSample, Sample } from "./sample.types.ts";

export type Pressure = "calm" | "busy" | "pressure";

/** What of a sample is the board's own and was set aside: a stall on the disk or the CPU, and the load past the cores. */
export type SetAside = OwnResource | "load";

/** The state, why it is that, how many samples in a row have been under the marks of `pressure` while it still stands, what was set aside as the board's own, when anything was, and, under `pressure`, what pressed at the last look that reached its marks. */
export type PressureState = Readonly<{ state: Pressure; why: string; quiet: number; setAside?: readonly SetAside[]; pressedOn?: readonly Resource[] }>;

/** The jobserver's last look: its sample of the host, and the state it judged. */
export type LastLook = Readonly<{ sample: Sample; state: PressureState | null }>;

/** One mark: what it is called, the figure a sample has, and the line it is held against. */
export type Mark = Readonly<{ name: string; on: Resource; of: (sample: HostSample) => number; atLeast: number }>;

/** The host's load and cores, as starts are held by them. */
export type LoadReading = Readonly<{ load: number; cores: number }>;

/** One case of the pressure table: its name, its sample, its own resources, the state it reaches and what it sets aside. */
export type PressureCase = { name: string; sample: HostSample; own: OwnResource[]; state: string; setAside: string[] | undefined };
