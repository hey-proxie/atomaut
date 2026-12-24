/**
 * What the store would make of a journal line, for a host that reads its own journal (HEY-321). These are the rules of the `shape` transform in `host/monitoring/vector/vector.yaml.in`, which runs VRL: a test
 * compares every expression and message id of the two, and both are tested on the same lines. PURE.
 * @module
 */
import { CODE_KIND } from "../../ticket-mode/failure-alerts/errors.ts";
import { unitOf } from "../journal.ts";

export const EVENT_IDS: Readonly<Record<string, "failed" | "started" | "restart">> = {
  d9b373ed55a64feb8242e02dbe79a49c: "failed",
  "39f53479d3a045ac8e11786248231fbf": "started",
  "5eb03494b6584870a536b337290809b3": "restart",
};

/** The expressions of the `shape` transform. */
export const SHAPE_RULES = {
  saysError: /(error|fail(ed|ure|s)?\b|exception|refused|denied|not found|cannot|could not|timed out|unreachable|in use)/i,
  accessLine: /^\S+ - - \[/,
  serverError: /(" |\] code )5\d\d\b/,
  keptReport: /^refused \d+ (path\(s\), each with its reason|HELD worktree)/,
  pruneUnit: /-(tmp|worktree)-prune\.service$/,
  keptPath: /^  (\/|\.\.\.and \d)/,
  testUnit: /-frozen-pages-test-\d+/,
} as const;

/** The priority of a line that states none, and the worst one that is not by itself an error. */
const INFO_PRIORITY = 6;
const ERROR_PRIORITY = 3;

export type Shaped = Readonly<{ unit: string; event: string; level: "info" | "error" }>;

/** The unit, event and level of the journal `entry` whose message is `line`. */
export function shapeOf(entry: Record<string, unknown>, line: string): Shaped {
  const unit = unitOf(entry);
  if (SHAPE_RULES.testUnit.test(unit)) return { unit, event: "log", level: "info" };
  const event = EVENT_IDS[String(entry.MESSAGE_ID)] ?? "log";
  return { unit, event, level: levelOf({ unit, line, event, priority: priorityOf(entry.PRIORITY) }) };
}

type Line = Readonly<{ unit: string; line: string; event: string; priority: number }>;

/** The level of the `line` that `unit` wrote, with its `event` and `priority`. A page server's access line is judged by its status alone: the path it asks for may say "error". */
function levelOf({ unit, line, event, priority }: Line): "info" | "error" {
  if (unit.startsWith("announcement-emulator-frozen-pages") && SHAPE_RULES.accessLine.test(line)) return SHAPE_RULES.serverError.test(line) ? "error" : "info";
  if (isNoFailure(unit, line)) return "info";
  return event === "failed" || priority <= ERROR_PRIORITY || SHAPE_RULES.saysError.test(line) ? "error" : "info";
}

/** Whether the `line` of `unit`, which may say "error" or "denied", is a known report of no failure. `who` is denied its own user database by its AppArmor profile, on every run, and still answers. */
function isNoFailure(unit: string, line: string): boolean {
  if (unit === "kernel" && line.includes('apparmor="DENIED"') && line.includes('profile="who"')) return true;
  return SHAPE_RULES.keptReport.test(line) || (SHAPE_RULES.pruneUnit.test(unit) && SHAPE_RULES.keptPath.test(line));
}

function priorityOf(written: unknown): number {
  const text = String(written);
  const priority = Number.parseInt(text, 10);
  return Number.isNaN(priority) ? INFO_PRIORITY : priority;
}

/** The store's own expression for a line's code tail, in JavaScript's spelling of a named group. */
const CODE_TAIL = new RegExp((/extract_regexp "(.*)" from _msg/.exec(CODE_KIND)?.[1] ?? "").replace("(?P<", "(?<"));

/** What makes two lines of one error differ, each with what stands in its place, the longest shapes first. A hex id is four or more hex digits with a number among them, or eight or more of any. */
const VARYING: readonly (readonly [RegExp, string])[] = [
  [/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, "<UUID>"],
  [/\d{4}-\d\d-\d\d([T ]\d\d:\d\d(:\d\d([.,]\d+)?)?(Z|[+-]\d\d:?\d\d)?)?/g, "<TIME>"],
  [/\b\d\d:\d\d(:\d\d([.,]\d+)?)?\b/g, "<TIME>"],
  [/\b\d{1,3}(\.\d{1,3}){3}\b/g, "<IP>"],
  [/(?<![\w:])(?=[0-9a-f:]*::|([0-9a-f]{1,4}:){7})[0-9a-f]{0,4}(:[0-9a-f]{0,4}){2,7}(?![\w:])/gi, "<IP>"],
  [/(?<![a-z0-9])(0x[0-9a-f]+|(?=[a-f]*\d)[0-9a-f]{4,}|[0-9a-f]{8,})(?![a-z0-9])/gi, "<N>"],
  [/\d+/g, "<N>"],
];

/** What an error `line` is counted under: `error=<code>` for one with a code tail, else its words without what varies. */
export function kindOf(line: string): string {
  const code = CODE_TAIL.exec(line)?.groups?.code;
  if (code !== undefined) return `error=${code}`;
  return VARYING.reduce((text, [shape, name]) => text.replace(shape, name), line);
}
