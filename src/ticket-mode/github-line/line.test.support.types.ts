import type { JobLine } from "../../plugins/contracts/code-host/ci.types.ts";
import type { HostView } from "../host-pressure/admission.types.ts";

/** What a test sets of a pool under the gate: the waits read, the open pull requests, the `tickets` block of its host file and its slots. */
export type GatedOptions = Readonly<{ waited?: readonly number[]; openPulls?: JobLine["openPulls"]; tickets?: Record<string, unknown>; max?: number; hostView?: () => HostView }>;

/** What a test sets of a line besides its waits. */
export type LineOptions = Readonly<{ running?: number; openPulls?: JobLine["openPulls"] }>;
