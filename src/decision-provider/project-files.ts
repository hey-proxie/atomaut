/** The two files a project keeps for the provider in `.agent-org/`: the switches that turn each use on, and the calibrated floors beside them. */
import type { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { Environment, ErrorWithCode, Floors, JsonFile, Switches, SwitchesReading, WarningSink } from "../decisions/decision-provider.types.ts";
import { projectRootOrRefuse } from "../lib/state-files/settings-root.ts";
import { isRecord } from "./answers.ts";

const SWITCHES_FILE = join(".agent-org", "decisions.json");
const FLOORS_NAME = "confidence-floors.json";

/**
 * The project's switch file, relative to the project root.
 *
 * @param projectDirectory the project directory the root is found from
 */
export const decisionSwitchesPath = (projectDirectory: string): string => join(projectRootOrRefuse(projectDirectory, "the decision switches (.agent-org/decisions.json)"), SWITCHES_FILE);

/**
 * The switches in `path`. Absent file: every use off, quietly. Unreadable, not JSON, not an object or a value that is not a boolean: every use off and ONE line naming the file,
 * which is all the line says -- the file's text is configuration somebody wrote and the line is not the place to echo it.
 *
 * @param path the switches file to read
 * @param environment the diagnostic, state and reader the file is read with
 */
export function readSwitches(path: string, environment: Environment): Switches {
  return readSwitchesChecked(path, environment).switches;
}

/**
 * {@link readSwitches}, and whether the file was there and could not be used: that is a different reason from a use that is simply off.
 *
 * @param path the switches file to read
 * @param environment the diagnostic, state and reader the file is read with
 * @param environment.diagnostic where a warning is said
 * @param environment.state the process state a warning is said once under
 * @param environment.read the reader the file is read with
 */
export function readSwitchesChecked(path: string, { diagnostic, state, read }: Environment): SwitchesReading {
  const file = readJsonFile(path, read);
  if (file.kind === "absent") return { switches: {}, unusable: false };
  if (file.kind === "unreadable") return switchesFileRefused(`${path} could not be read as JSON`, { diagnostic, state });
  if (!isRecord(file.value) || Object.values(file.value).some((v) => typeof v !== "boolean")) return switchesFileRefused(`${path} is not an object of booleans`, { diagnostic, state });
  return { switches: file.value as Switches, unusable: false };
}

function readJsonFile(path: string, read: typeof readFileSync): JsonFile {
  try {
    return { kind: "parsed", value: JSON.parse(String(read(path, "utf8"))) };
  } catch (error) {
    const isAbsent = (error as ErrorWithCode)?.code === "ENOENT";
    return { kind: isAbsent ? "absent" : "unreadable" };
  }
}

function switchesFileRefused(what: string, sink: WarningSink): SwitchesReading {
  warnSwitchesOnce(what, sink);
  return { switches: {}, unusable: true };
}

function warnSwitchesOnce(what: string, sink: WarningSink): void {
  warnOnce("switches", `atomaut: decision-provider: ${what}, so every decision use is off and takes its deterministic rule`, sink);
}

/**
 * The one-line warnings already said under each process state, by kind: each kind is said once for the life of its state. The floors' warning is a kind of its own,
 * so a malformed switches file does not swallow it. Kept beside the state, not on it, so reading a file never writes the caller's state.
 */
const warned = new WeakMap<object, Set<"switches" | "floors">>();

/**
 * Says `line` on `diagnostic` unless a line of this `kind` was already said under `state`.
 *
 * @param kind which warning this is, so each kind is said once
 * @param line the one-line warning
 * @param sink where the warning is said, and the process state it is said under
 * @param sink.diagnostic where the warning is said
 * @param sink.state the process state the warning is said once under
 */
function warnOnce(kind: "switches" | "floors", line: string, { diagnostic, state }: WarningSink): void {
  const said = warned.get(state) ?? new Set();
  if (said.has(kind)) return;
  warned.set(state, said.add(kind));
  diagnostic(line);
}

/**
 * The calibrated floors beside the switches file the caller named (both are in `.agent-org/`), so a
 * caller that gives no switches path gets no calibrated floors. The floors sit beside the switches, not in them, since that file must hold booleans only: a number there would switch every use off.
 *
 * @param path the switches file the caller named, or undefined for none
 * @param environment the diagnostic, state and reader the floors file is read with
 * @returns the calibrated floors, empty for no switches path
 */
export function floorsOf(path: string | undefined, environment: Environment): Floors {
  return path === undefined ? new Map<string, number>() : readFloors(join(dirname(path), FLOORS_NAME), environment);
}

/**
 * The calibrated floors in `path`. Absent file: none, quietly. Unreadable, not JSON, not an object, or a value that is not a number from 0 to 1: none, and ONE line naming the file.
 * A value outside 0 to 1 is not a floor anyone can meet (above 1) or a floor that asks nothing (below 0), so the whole file is refused rather than the one value.
 *
 * @param path the calibrated floors file to read
 * @param environment the diagnostic, state and reader the file is read with
 * @param environment.diagnostic where a warning is said
 * @param environment.state the process state a warning is said once under
 * @param environment.read the reader the file is read with
 */
function readFloors(path: string, { diagnostic, state, read }: Environment): Floors {
  const file = readJsonFile(path, read);
  if (file.kind === "absent") return new Map();
  if (file.kind === "unreadable" || isMalformedFloors(file.value)) {
    warnFloorsOnce(path, { diagnostic, state });
    return new Map();
  }
  return new Map(Object.entries(file.value as Record<string, number>));
}

/**
 * Whether a floors file's value is not an object of numbers from 0 to 1.
 *
 * @param value the value read from the floors file
 */
function isMalformedFloors(value: unknown): boolean {
  return !isRecord(value) || Object.values(value).some((v) => typeof v !== "number" || !(v >= 0 && v <= 1));
}

function warnFloorsOnce(path: string, sink: WarningSink): void {
  warnOnce("floors", `atomaut: decision-provider: ${path} could not be used as calibrated floors (an object of numbers from 0 to 1), so every question takes the host's floor`, sink);
}
