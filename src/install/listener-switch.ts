/**
 * STARTS AND STOPS THE LISTENER AS `atomaut plugin` TURNS MESSAGING ON OR OFF (HEY-374). A leaf apart from `listener-upkeep.ts`: the Settings page's request thread loads it, so it must not
 * load the service manager, which runs programs synchronously. It runs `atomaut` as an asynchronous child.
 * @module
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export type ListenerSwitch = "start" | "stop";
/** What a switch of the listener did: `said` is the service's own words when it was refused. */
export type SwitchDone = Readonly<{ ok: boolean; said: string }>;
export type SwitchListener = (want: ListenerSwitch) => Promise<SwitchDone>;

/** What the live switch runs on: the platform, whether the listener is registered, and `atomaut <args>` as a child. */
type SwitchSeams = Readonly<{ platform: NodeJS.Platform; registered: () => boolean; runAtomaut: (args: readonly string[]) => Promise<SwitchDone> }>;

/** The listener's plist under `home`, which `unitFor` writes. */
export const listenerPlist = (home: string): string => join(home, "Library", "LaunchAgents", "io.github.atomaut.listener.plist");

/**
 * The live switch of this machine, run without holding the caller's thread.
 * @param platform the machine's platform
 * @param home the home folder the listener's plist is in
 */
export function liveSwitchListener(platform: NodeJS.Platform, home: string): SwitchListener {
  return switchListenerWith({ platform, registered: () => existsSync(listenerPlist(home)), runAtomaut: runBin });
}

/**
 * Runs `atomaut start listener` or `atomaut stop listener`, on macOS only. A stop with no registered listener has nothing to stop.
 * @param seams `platform`, whether the listener is `registered`, and `runAtomaut`
 */
export function switchListenerWith(seams: SwitchSeams): SwitchListener {
  return async (want) => (hasNothingToSwitch(seams, want) ? { ok: true, said: "" } : seams.runAtomaut([want, "listener"]));
}

const hasNothingToSwitch = ({ platform, registered }: SwitchSeams, want: ListenerSwitch): boolean => platform !== "darwin" || (want === "stop" && !registered());

function runBin(args: readonly string[]): Promise<SwitchDone> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL("../bin.ts", import.meta.url)), ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let said = "";
    const hear = (chunk: Buffer) => { said += chunk.toString(); };
    child.stdout.on("data", hear);
    child.stderr.on("data", hear);
    child.on("error", (error) => resolve({ ok: false, said: error.message }));
    child.on("close", (status) => resolve({ ok: status === 0, said: said.trim() }));
  });
}
