/** A switch the listener can be given: start it, or stop it. */
export type ListenerSwitch = "start" | "stop";

/** What a switch of the listener did: `said` is the service's own words when it was refused. */
export type SwitchDone = Readonly<{ ok: boolean; said: string }>;

/** Switches the listener on or off, and gives what it did. */
export type SwitchListener = (want: ListenerSwitch) => Promise<SwitchDone>;

/** What the live switch runs on: the platform, whether the listener is registered, and `atomaut <args>` as a child. */
export type SwitchSeams = Readonly<{ platform: NodeJS.Platform; registered: () => boolean; runAtomaut: (arguments_: readonly string[]) => Promise<SwitchDone> }>;
