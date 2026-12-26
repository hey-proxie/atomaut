import type { FakeHelperOptions } from "../fakes/fake-helper.types.ts";
import type { Processes, Sleep } from "../seams.types.ts";

/** Whether the microphone is granted to the helper, refused, or not yet asked for. */
export type Microphone = "granted" | "denied" | "undetermined";

/** `input` is the name of the input the helper last recorded from (the system's default input), null before its first capture. */
export type HelperStatus = Readonly<{ version: number; microphone: Microphone; playing: boolean; input: string | null }>;

/** What a helper client is given: the app and its socket, the processes that start it, how to sleep, and whether a path exists. */
export type HelperPorts = Readonly<{
  app: string; socket: string; processes: Processes; sleep: Sleep; exists: (path: string) => boolean;
}>;

/** What a play is told: `signal` cuts it, and `onPlaying` is called once the helper has the request, which is when the speech queue should record it. */
export type PlayOptions = Readonly<{ signal: AbortSignal; onPlaying?: () => void }>;

/** The options of a test world: the fake helper's options, and whether it is running at once and whether its app is built. */
export type WorldOptions = FakeHelperOptions & Readonly<{ running?: boolean; built?: boolean }>;
