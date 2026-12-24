/** The canary's options, as the host file's `machineryCanary` block sets them, and the reader that says what is wrong with a block. */
import { readFileSync } from "node:fs";
import { hostConfigPath } from "../host/host-config.ts";
import { MAX_REASON_CHARS } from "./thresholds.ts";

/** The key of `host.json` that carries the options; read as raw JSON so a host that never set it is unchanged. */
export const CANARY_OPTIONS_KEY = "machineryCanary";
export type CanaryOptions = { enabled: boolean, windowMinutes: number, degradeFactor: number, minRise: number, suppressionMinutes: number };
/** ON BY DEFAULT, because it protects any adopter (the row, change 4). */
export const DEFAULT_CANARY_OPTIONS: Readonly<CanaryOptions> = Object.freeze({ enabled: true, windowMinutes: 60, degradeFactor: 2, minRise: 3, suppressionMinutes: 15 });
const OPTION_BOUNDS: Readonly<Record<string, readonly [number, number]>> = Object.freeze({ windowMinutes: [5, 1440], degradeFactor: [1, 100], minRise: [1, 100000], suppressionMinutes: [1, 1440] });

/** Reads the host's `host.json` at `path` through `read`: the options, and the problem with them if there is one; an unreadable file is the defaults and says so. */
export function readCanaryOptions({ path = hostConfigPath(), read = (file) => readFileSync(file, "utf8") }: { path?: string; read?: (path: string) => string; } = {}): { options: Readonly<CanaryOptions>, problem: string | null } {
  try {
    return parseCanaryOptions(read(path));
  } catch (error) {
    return { options: DEFAULT_CANARY_OPTIONS, problem: `${path} could not be read (${String((error as Error).message).split("\n")[0].slice(0, MAX_REASON_CHARS)})` };
  }
}

/**
 * The options of a `host.json`'s `text`: `machineryCanary: { enabled?, windowMinutes?, degradeFactor?, minRise?, suppressionMinutes? }`. A key that is not one of them, or a value out of its bounds, is a
 * `problem` and the DEFAULTS stand, because a mistyped threshold ignored in silence is a canary that never bites (`project-config.ts`'s rule for `routing`). Absent is the defaults, with no problem.
 */
export function parseCanaryOptions(text: string | null): { options: Readonly<CanaryOptions>, problem: string | null } {
  const fallback = (problem: string | null) => ({ options: DEFAULT_CANARY_OPTIONS, problem });
  if (text === null) return fallback(null);
  const read = canaryBlockOf(text);
  if ("problem" in read) return fallback(read.problem);
  return optionsOfBlock(read.block);
}

function canaryBlockOf(text: string): { block: unknown } | { problem: string } {
  try {
    return { block: (JSON.parse(text) as Record<string, unknown>)[CANARY_OPTIONS_KEY] };
  } catch (error) {
    return { problem: `host.json is not JSON (${String((error as Error).message).slice(0, MAX_REASON_CHARS)})` };
  }
}

function optionsOfBlock(block: unknown): { options: Readonly<CanaryOptions>, problem: string | null } {
  const fallback = (problem: string | null) => ({ options: DEFAULT_CANARY_OPTIONS, problem });
  if (block === undefined) return fallback(null);
  if (typeof block !== "object" || block === null || Array.isArray(block)) return fallback(`${CANARY_OPTIONS_KEY} is not an object`);
  const given = block as Record<string, unknown>;
  const unknownKey = Object.keys(given).find((key) => key !== "enabled" && OPTION_BOUNDS[key] === undefined);
  if (unknownKey !== undefined) return fallback(`${CANARY_OPTIONS_KEY}.${unknownKey} is not an option (${["enabled", ...Object.keys(OPTION_BOUNDS)].join(", ")})`);
  if (given.enabled !== undefined && typeof given.enabled !== "boolean") return fallback(`${CANARY_OPTIONS_KEY}.enabled is not true or false`);
  const outOfBounds = Object.keys(OPTION_BOUNDS).find((key) => given[key] !== undefined && !(typeof given[key] === "number" && given[key] >= OPTION_BOUNDS[key][0] && given[key] <= OPTION_BOUNDS[key][1]));
  if (outOfBounds !== undefined) return fallback(`${CANARY_OPTIONS_KEY}.${outOfBounds} must be a number from ${OPTION_BOUNDS[outOfBounds][0]} to ${OPTION_BOUNDS[outOfBounds][1]}`);
  return { options: { ...DEFAULT_CANARY_OPTIONS, ...given } as CanaryOptions, problem: null };
}
