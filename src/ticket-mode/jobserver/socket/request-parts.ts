// @ts-check
/** What the parts of a request must be: each op's table of them, and the request read by it. */
import type { Ask, Message } from "../index.types.ts";
import type { ValueTest } from "../socket.types.ts";

/** The longest name of a command or of its scope. */
const NAME_LIMIT = 200;

export const isPid = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;
const isName = (value: unknown): boolean => typeof value === "string" && value !== "" && value.length <= NAME_LIMIT;

/** `value` when it is a text, else empty. PURE. */
export const textOf = (value: unknown): string => (typeof value === "string" ? value : "");

/** The parts of an `acquire` a caller may leave out, each with the test it passes when given. */
const OPTIONAL: Readonly<Record<string, ValueTest>> = {
  jobs: (value) => Number.isSafeInteger(value) && (value as number) >= 1,
  minJobs: (value) => Number.isSafeInteger(value) && (value as number) >= 1,
  memoryBytes: (value) => Number.isFinite(value) && (value as number) >= 0,
  leastBytes: (value) => Number.isFinite(value) && (value as number) >= 0,
  command: isName,
  scope: isName,
  wait: (value) => typeof value === "boolean",
  detached: (value) => typeof value === "boolean",
  single: (value) => typeof value === "boolean",
  elastic: (value) => typeof value === "boolean",
  capsApart: (value) => typeof value === "boolean",
  wide: (value) => typeof value === "boolean",
  suite: (value) => typeof value === "boolean",
  askedAt: (value) => Number.isFinite(value),
  learnCores: (value) => typeof value === "boolean",
  ownJobs: (value) => typeof value === "boolean",
  runsBreakCheck: (value) => typeof value === "boolean",
};

const isCount = (value: unknown): boolean => Number.isSafeInteger(value) && (value as number) >= 1;

/** The parts of a `share`, each with the test it passes: those a caller may leave out pass when not given. */
export const SHARE_PARTS: Readonly<Record<string, ValueTest>> = {
  pid: isCount,
  name: isName,
  command: (value) => value === undefined || isName(value),
  scope: (value) => value === undefined || isName(value),
  at: (value) => Number.isFinite(value),
  startedJobs: isCount,
  most: (value) => value === undefined || isCount(value),
  least: (value) => value === undefined || isCount(value),
  perJobBytes: (value) => Number.isFinite(value) && (value as number) > 0,
  allowedPerJobBytes: (value) => value === undefined || (Number.isFinite(value) && (value as number) > 0),
  running: (value) => Number.isSafeInteger(value) && (value as number) >= 0,
  jobs: (value) => value === undefined || isCount(value),
  ownJobs: (value) => value === undefined || typeof value === "boolean",
};

const isBytes = (value: unknown): boolean => Number.isFinite(value) && (value as number) >= 0;

/** Whether `value` is left out, or passes `isPart`. PURE. */
const optional = (isPart: ValueTest) => (value: unknown): boolean => value === undefined || isPart(value);

/** The longest reason a local estimate is said to have been used for. */
export const REASON_LIMIT = 500;

/** Whether `value` is what an elastic lease keeps. PURE. */
function isElasticPart(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const { startedJobs, perJobBytes, allowedPerJobBytes, most, least, workers } = value as Message;
  return isCount(startedJobs) && isBytes(perJobBytes) && (perJobBytes as number) > 0 && optional(isBytes)(allowedPerJobBytes) && [most, least, workers].every(optional(isCount));
}

/** Whether `value` is the record of a lease booked at what its command was seen to use. PURE. */
function isLearntPart(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const { had, used, runs, limit } = value as Message;
  return isCount(had) && isBytes(used) && isCount(runs) && optional(isBytes)(limit);
}

/** The parts of a `hold`, as {@link SHARE_PARTS} are those of a `share`. */
export const HOLD_PARTS: Readonly<Record<string, ValueTest>> = {
  pid: isCount,
  name: isName,
  command: optional(isName),
  scope: optional(isName),
  jobs: isCount,
  memoryBytes: isBytes,
  allowedBytes: optional(isBytes),
  at: isBytes,
  asked: optional(isCount),
  single: optional((value) => typeof value === "boolean"),
  elastic: optional(isElasticPart),
  baselineBytes: optional(isBytes),
  givesBack: optional((value) => typeof value === "boolean"),
  namedMemory: optional((value) => typeof value === "boolean"),
  isLimitBooked: optional((value) => typeof value === "boolean"),
  suite: optional(isCount),
  minJobs: optional(isCount),
  runsBreakCheck: optional((value) => typeof value === "boolean"),
  learnt: optional(isLearntPart),
  wasFixed: optional((value) => typeof value === "boolean"),
  ownJobs: optional((value) => typeof value === "boolean"),
  estimated: optional((value) => typeof value === "string" && value.length <= REASON_LIMIT),
};

export const STOPPED_PARTS: Readonly<Record<string, ValueTest>> = { pid: isCount, scope: isName, peakBytes: isBytes, capBytes: isBytes };

/** The parts of `message` that `parts` names, or why they are not those. PURE. */
export function partsOf<T>(message: Message, parts: Readonly<Record<string, ValueTest>>): T | string {
  const wrong = Object.entries(parts).find(([key, holds]) => !holds(message[key]));
  if (wrong !== undefined) return `${wrong[0]} is not of its kind`;
  return Object.fromEntries(Object.keys(parts).flatMap((key) => (message[key] === undefined ? [] : [[key, message[key]]]))) as T;
}

/** The request of `message`, or why it is none. PURE. */
export function askOf(message: Message): Ask | string {
  const { pid, name } = message;
  if (!isPid(pid)) return "pid must be a process id";
  if (!isName(name)) return "name must be a short non-empty text";
  const given = Object.entries(OPTIONAL).filter(([key]) => message[key] !== undefined);
  const wrong = given.find(([key, holds]) => !holds(message[key]));
  if (wrong !== undefined) return `${wrong[0]} is not of its kind`;
  return { pid, name: name as string, ...Object.fromEntries(given.map(([key]) => [key, message[key]])) };
}
