/**
 * `atomaut skill-cost`: reads the ticket transcripts on this host and answers the report as text or JSON. It calls no model and no network.
 */
import { reportOf } from "./report.ts";
import { reportText } from "./report-text.ts";
import { projectsRoot, readSession, ticketSessions } from "./session-files.ts";
import type { Options } from "./skill-cost.types.ts";

const DEFAULT_SESSIONS = 182;
const USAGE = "atomaut skill-cost [--sessions <n>] [--ticket <KEY>]... [--since <date>] [--json]";

/**
 * @param argv the command's arguments
 * @param environment where Claude Code's folder is named
 */
export function skillCostAnswer(argv: readonly string[], environment: NodeJS.ProcessEnv): string {
  const { json, ...selection } = optionsOf(argv);
  const report = reportOf(ticketSessions(projectsRoot(environment), selection).map(readSession));
  return json ? JSON.stringify(report, null, 2) : reportText(report);
}

function optionsOf(argv: readonly string[]): Options {
  const rest = [...argv];
  let options: Options = { sessions: DEFAULT_SESSIONS, tickets: [], json: false };
  while (rest.length > 0) options = withFlag(options, rest.shift() as string, rest);
  return options;
}

/**
 * @param options what has been asked so far
 * @param flag the argument being read
 * @param rest the arguments after it, from which its value is taken
 */
function withFlag(options: Options, flag: string, rest: string[]): Options {
  switch (flag) {
    case "--json": { return { ...options, json: true }; }
    case "--sessions": { return { ...options, sessions: countOf(flag, rest.shift()) }; }
    case "--ticket": { return { ...options, tickets: [...options.tickets, valueOf(flag, rest.shift())] }; }
    case "--since": { return { ...options, since: dateOf(flag, rest.shift()) }; }
    default: { throw new Error(`unknown argument ${flag}; usage: ${USAGE}`); }
  }
}

/** The `value` given to `flag`, which needs one. */
function valueOf(flag: string, value: string | undefined): string {
  if (value === undefined || value.startsWith("--")) throw new Error(`${flag} needs a value; usage: ${USAGE}`);
  return value;
}

/** The `value` of `flag` as a count of 1 or more. */
function countOf(flag: string, value: string | undefined): number {
  const count = Number(valueOf(flag, value));
  if (!Number.isSafeInteger(count) || count < 1) throw new RangeError(`${flag} needs a whole number of 1 or more, not ${value}`);
  return count;
}

/** The `value` of `flag` as a time. */
function dateOf(flag: string, value: string | undefined): number {
  const at = Date.parse(valueOf(flag, value));
  if (Number.isNaN(at)) throw new RangeError(`${flag} needs a date such as 2027-01-01, not ${value}`);
  return at;
}
