/**
 * A LINT OF THE WHOLE TREE ASKS THE BOARD FOR ITS MEMORY FIRST (HEY-573). Bare in a run's shell it has no memory limit and the board does not count it: two at once took the host out of memory. So
 * `npm run lint` and `lint:types` start themselves again under `atomaut budget run`, as a whole test run does, with a booking measured on a cold run. A lint of named files takes no lease.
 */
import { readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";

import { attempt } from "../../src/lib/attempt.ts";
import { isInsideBudget, startLeased, startUnderBudget } from "../../src/suite-slots/leased-start.ts";
import type { LeasedStart } from "../../src/suite-slots/leased-start.types.ts";
import { runUnitIn } from "../../src/suite-slots/run-of-process.ts";
import { RUN_UNIT_ENV } from "../../src/ticket-mode/run-scope/scope.ts";
import type { CgroupText, CreateEslintOptions, LintScope, LintWords, ParsedWords, WholeLint } from "./whole-lint.types.ts";

/**
 * What each whole lint books: the most one cold run in one process was seen to hold on ai-server, plus 10%, rounded up to 512 MB. The limit is the one every lease has (`capOf`, ADR 0035).
 * `lint:types` (heap 5120 MB, no cache): peak 5.01 GiB (5378666496 bytes), 2026-12-29. `lint`: its process held 2.48 GiB (650017 pages) when the host ran out of memory on 2026-12-30, more than the 1.71 GiB `memory.peak` (1837391872 bytes) of a run with its cache removed first.
 */
export const BOOKINGS: Readonly<Record<WholeLint, string>> = { lint: "3G", "lint:types": "6G" };

/** What a `mixed` lint is told: the folder or pattern would be linted with no lease, and leaving it out would pass it unread. */
const MIXED_REFUSED = "lint: name files, or folders and patterns, not both: beside a named file, a folder or a pattern would be linted with no lease (HEY-573)\n";

/** What a whole lint the budget gave no lease says and answers: bare, it has no memory limit and the board does not count it (HEY-610). */
const UNLEASED = { said: "lint: the budget gave this whole lint no lease, so it does not run: without one it has no memory limit and the board does not count it. Lint named files, or run it again later (HEY-610)\n", code: 1 } as const;

/** Say why a `mixed` lint is refused, and answer the exit status of one. */
export function refuseMixed(): number {
  process.stderr.write(MIXED_REFUSED);
  return 2;
}

/**
 * What `args` ask a lint script for, read with the options of the ESLint at `eslintEntry`, so an option's value is not a file. A named file is a word that is one on disk under `root`.
 * Arguments ESLint refuses ask for the whole tree: the lint then says why itself.
 */
export function lintScope({ root, eslintEntry, args }: LintWords): LintScope {
  const createOptions = createRequire(eslintEntry)(join(dirname(eslintEntry), "..", "lib", "options.js")) as CreateEslintOptions;
  const parsed = attempt(() => createOptions().parse(args, { slice: 0 }));
  if (!parsed.ok) return "whole";
  if (isLintless(parsed.value)) return "as-given";
  const kinds = new Set(parsed.value._.map((word) => kindOf(root, word)));
  if (!kinds.has("file")) return "whole";
  return kinds.has("wide") ? "mixed" : "as-given";
}

const isLintless = ({ help, version, envInfo, stdin, printConfig }: ParsedWords): boolean => [help, version, envInfo, stdin].includes(true) || printConfig !== undefined;

/** Whether `word`, under `root`, names a file, something that stands for many (a folder or a pattern), or nothing on disk, which ESLint passes over. */
function kindOf(root: string, word: string): "file" | "wide" | "missing" {
  const found = statSync(resolve(root, word), { throwIfNoEntry: false });
  if (found?.isFile() === true) return "file";
  return found?.isDirectory() === true || word.includes("*") ? "wide" : "missing";
}

/**
 * Whether a whole lint runs in one process: under a `memory.max`, under a budget run, or in a run, where a lint with no board to ask goes on. Never on a runner, where nothing changes. A run's shell names it
 * in its environment, an empty name meaning none; a reviewer's names none, so its cgroup is asked.
 * @param environment the caller's environment
 * @param limit the bytes the command may use, or null for no limit
 * @param cgroup the text of the caller's `/proc/<pid>/cgroup`
 */
export function isOneProcess(environment: NodeJS.ProcessEnv, limit: number | null, cgroup: CgroupText = ownCgroupText): boolean {
  if (environment.CI) return false;
  if (limit !== null || isInsideBudget(environment)) return true;
  const named = environment[RUN_UNIT_ENV];
  return named === undefined ? runUnitIn(cgroup()) !== null : named !== "";
}

const ownCgroupText = (): string => {
  const read = attempt(() => readFileSync("/proc/self/cgroup", "utf8"));
  return read.ok ? read.value : "";
};

/**
 * Run this very command again under a lease of the booking of `name`, asked as `request` says, and answer its exit status. Null when the caller is to lint itself, for the reasons `startLeased` gives; a budget that gave no lease is not one of them.
 * The lease is one process (`--single`), which always gets its whole memory, where the wide ask of a test run would not.
 */
export async function leaseWholeLint(name: WholeLint, request: Omit<LeasedStart, "name">): Promise<number | null> {
  const start = request.start ?? startUnderBudget;
  const ownFlags = ["budget", "run", `--name=${name}`, "--single", `--memory=${BOOKINGS[name]}`];
  return startLeased({ ...request, name, refusal: UNLEASED, start: (argv, marking) => start([...ownFlags, ...argv.slice(argv.indexOf("--"))], marking) });
}
