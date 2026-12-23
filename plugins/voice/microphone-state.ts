// @ts-check
/**
 * module: what the running listener says about its microphone, in a file `atomaut doctor` reads (HEY-71)
 *
 * macOS gives the microphone to a PROGRAM: the node that launchd starts for the listener service holds one grant, and the terminal that runs `atomaut doctor` holds another. Doctor's own
 * recording therefore says nothing of the service's grant, so the service writes down what it hears: `<state>/voice/microphone.json`, `{ state, binary, pid, at }`, readable by its owner
 * alone, holding no audio and no words. `binary` is the program the grant belongs to, the real path of the node that runs the listener (`bin.ts` starts it as a child of the node launchd started, by `process.execPath`); `pid` lets doctor tell a listener that still runs from one that is gone.
 */
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PRIVATE_FILE } from "./queue-files.ts";
import { reasonOf } from "./reason.ts";

export const MICROPHONE_FILE = "microphone.json";
const PRIVATE_DIRECTORY = 0o700;

export type MicrophoneState = Readonly<{ state: "silent" | "hearing"; binary: string; pid: number; at: string }>;

/** Records `state` in `directory`, renamed into place whole so that doctor never reads half of it. Answers why it could not, or null: the record is for doctor, and a listener that cannot write it still listens. */
export function recordMicrophoneState(directory: string, state: MicrophoneState): string | null {
  try {
    writeWhole(directory, state);
    return null;
  } catch (error) {
    return reasonOf(error);
  }
}

/** Removes what an earlier listener recorded in `directory`, so doctor does not describe that one while a new one has not opened the microphone. Answers why it could not, or null. */
export function forgetMicrophoneState(directory: string): string | null {
  try {
    rmSync(join(directory, MICROPHONE_FILE), { force: true });
    return null;
  } catch (error) {
    return reasonOf(error);
  }
}

/** Writes `state` into `directory` through a temporary file that is renamed over the last one. */
function writeWhole(directory: string, state: MicrophoneState): void {
  mkdirSync(directory, { recursive: true, mode: PRIVATE_DIRECTORY });
  const temporary = join(directory, `.${MICROPHONE_FILE}.${state.pid}`);
  writeFileSync(temporary, JSON.stringify(state), { mode: PRIVATE_FILE });
  renameSync(temporary, join(directory, MICROPHONE_FILE));
}

/** What the listener last recorded in `directory`, read through `readFile`, which throws for a file that is not there; null when it never has, or the file is not a state. */
export function readMicrophoneState(directory: string, readFile: (path: string) => string): MicrophoneState | null {
  try {
    return stateOf(JSON.parse(readFile(join(directory, MICROPHONE_FILE))));
  } catch {
    return null;
  }
}

/** `found` as a state, or null when it is not one. */
function stateOf(found: Partial<MicrophoneState> | null): MicrophoneState | null {
  const isState = found !== null && typeof found === "object" && (found.state === "silent" || found.state === "hearing")
    && typeof found.binary === "string" && typeof found.pid === "number" && typeof found.at === "string";
  return isState ? (found as MicrophoneState) : null;
}
