import type { HelperClient } from "./helper-link/helper-client.ts";
import type { FakeHelperOptions } from "./fakes/fake-helper.types.ts";
import type { MicrophoneState } from "./microphone-state.types.ts";
import type { ProcessAlive } from "./index.types.ts";

/** Finds a program on the PATH by its name: its path, or null when it is not there. */
export type ProgramFinder = (name: string) => string | null;

/** What the rows ask of the machine besides their dependencies: where a player is, whether a process is still there, and the voice helper when the project's `capture` is `"helper"`. */
export type CheckPorts = Readonly<{ findProgram: ProgramFinder; isAlive: ProcessAlive; helper?: HelperClient }>;

/** What the helper rows ask of the machine: the voice helper itself, and whether a process is still there. */
export type HelperRowPorts = Readonly<{ helper: HelperClient; isAlive: ProcessAlive }>;

/** What a doctor test has the machine be: which servers are down, which programs exist, what the microphone does, and what the listener wrote. */
export type DoctorWorld = { down?: string[]; ffmpeg?: boolean; microphone?: boolean; silent?: boolean; players?: string[]; listener?: MicrophoneState };

/** What a doctor test over the voice helper has: whether the app is built, what verifying it answers, a helper that runs, and what the listener wrote. */
export type WithHelperOptions = { built?: boolean; codesign?: number; running?: FakeHelperOptions; listener?: MicrophoneState };
