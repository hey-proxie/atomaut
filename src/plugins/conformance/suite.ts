// @ts-check
import { ConformanceError } from "../../messaging/providers/provider-contract.ts";
import type { Concern } from "../concerns.ts";

export type Skipped = Readonly<{ check: string; reason: string }>;
export type ConformanceResult = Readonly<{ passed: readonly string[]; skipped: readonly Skipped[] }>;

/** One check: it throws (or rejects) with a message when the implementation is wrong. */
export type Run<Subject> = (subject: Subject) => unknown;
/** A check that applies only to an implementation that has the operation: `applies` says so, and `reason` is what a skip says. */
export type Conditional<Subject> = Readonly<{ applies: (subject: Subject) => boolean; reason: string; run: Run<Subject> }>;

/** What a suite throws: the concern, every failed check with its message, and what passed and was skipped before it. */
export class ContractError extends ConformanceError {
  readonly concern: Concern;

  constructor(concern: Concern, options: { failures: { check: string; message: string }[]; passed: string[]; skipped: Skipped[] }) {
    super(options.failures, options.passed, options.skipped);
    this.concern = concern;
    this.message = `${concern} plugin failed its contract suite: ${options.failures.map((failure) => `${failure.check} (${failure.message})`).join("; ")}`;
  }
}

/** Throws `message` unless `condition` holds: the check's way to fail. */
export function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
export const isString = (value: unknown): value is string => typeof value === "string";

/**
 * Whether `value` is a function: every contract object is checked for the operations it must have before any of them is called.
 * @param subject the value whose operations are checked
 * @param names the operations it must have
 */
export const hasFunctions = (subject: unknown, names: readonly string[]): boolean => isObject(subject) && names.every((name) => typeof subject[name] === "function");

/**
 * Run `always` (every check) and then `conditional` (each only where it applies) against `subject`, after `shape`, which must hold or nothing else is run.
 * A check that does not apply is skipped with its reason and never counted as a pass, so a suite that skipped everything is not green.
 * @param concern the concern the suite checks
 * @param subject the implementation the checks run against
 * @param tables the shape check, the always checks and the conditional checks
 * @throws ContractError listing each failed check
 */
export async function runChecks<Subject>(concern: Concern, subject: Subject, tables: Readonly<{
  shape: Run<Subject>; always: Readonly<Record<string, Run<Subject>>>; conditional?: Readonly<Record<string, Conditional<Subject>>>;
}>): Promise<ConformanceResult> {
  const tally: Tally = { failures: [], passed: [], skipped: [] };
  if (!(await attempt("shape", () => tables.shape(subject), tally.failures))) throw new ContractError(concern, { failures: tally.failures, passed: tally.passed, skipped: tally.skipped });
  tally.passed.push("shape");
  await runEveryCheck({ subject, tables, tally });
  if (tally.failures.length > 0) throw new ContractError(concern, { failures: tally.failures, passed: tally.passed, skipped: tally.skipped });
  return { passed: tally.passed, skipped: tally.skipped };
}

type Tally = { failures: { check: string; message: string }[]; passed: string[]; skipped: Skipped[] };

async function runEveryCheck<Subject>({ subject, tables, tally }: Readonly<{ subject: Subject; tables: Readonly<{ always: Readonly<Record<string, Run<Subject>>>; conditional?: Readonly<Record<string, Conditional<Subject>>> }>; tally: Tally }>): Promise<void> {
  for (const [check, run] of Object.entries(tables.always)) {
    if (await attempt(check, () => run(subject), tally.failures)) tally.passed.push(check);
  }
  for (const [check, { applies, reason, run }] of Object.entries(tables.conditional ?? {})) {
    if (!applies(subject)) tally.skipped.push({ check, reason });
    else if (await attempt(check, () => run(subject), tally.failures)) tally.passed.push(check);
  }
}

async function attempt(check: string, run: () => unknown, failures: { check: string; message: string }[]): Promise<boolean> {
  try {
    await run();
    return true;
  } catch (error) {
    failures.push({ check, message: error instanceof Error ? error.message : String(error) });
    return false;
  }
}
