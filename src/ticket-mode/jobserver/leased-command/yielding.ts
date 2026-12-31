// @ts-check
/**
 * The commands that yield a busy core (HEY-501): a break check and a test run get a low CPU weight, so that a reading or a measurement is served first. PURE.
 *
 * THE WEIGHT ACTS ONLY WHILE PROCESSES COMPETE FOR A CORE, so it is set once and costs nothing on a quiet host. A command not read as one of these keeps systemd's 100.
 */
import { basename } from "node:path";

import { nodeOptions, pastOptions, pastWrappers, PNPM_OPTIONS } from "./one-process.ts";
import type { Recognised } from "./yielding.types.ts";

/** The `systemd-run` arguments of a scope that yields: the weight the runs' slice already has against the rest of the host. */
export const YIELDING_PROPERTIES: readonly string[] = ["-p", "CPUWeight=25"];

const PACKAGE_MANAGERS = new Set(["pnpm", "npm", "yarn"]);
const PACKAGE_SCRIPTS = new Set(["test", "check:changed"]);
const TEST_RUNNERS = new Set(["rstest", "vitest", "jest", "pytest"]);
const PYTHON = /^python(?:3(?:\.\d+)?)?$/;
const PYTHON_TESTS = new Set(["pytest", "unittest"]);
const BIN = /(?:^|\/)bin\.[cm]?[jt]s$/;
const BREAK_CHECK = "break-check";
const SCRIPT_FILE = /\.[cm]?[jt]s$/;
const CHANGED_CHECK_FILE = /(?:^|\/)scripts\/check-changed\.ts$/;

/** A package manager, the `program`, whose verb or script among `words` is a test or the changed-files check. PURE. */
const packageScript: Recognised = (program, words) => PACKAGE_MANAGERS.has(program) && PACKAGE_SCRIPTS.has(scriptOf(words));

/** The script or verb a package manager runs, among its `words`. PURE. */
function scriptOf(words: readonly string[]): string {
  const [verb, script] = pastOptions(words, PNPM_OPTIONS) ?? [];
  return (verb === "run" ? script : verb) ?? "";
}

/** The changed-files check: the `program` is a package manager whose script among `words` is it, or `node` with its file as the script it runs. A `--plan` of it runs none of its stages. PURE. */
const changedCheck: Recognised = (program, words) => {
  if (words.includes("--plan")) return false;
  if (PACKAGE_MANAGERS.has(program)) return scriptOf(words) === "check:changed";
  return program === "node" && CHANGED_CHECK_FILE.test(words.find((word) => SCRIPT_FILE.test(word)) ?? "");
};

const testRunner: Recognised = (program) => TEST_RUNNERS.has(program);

/** `python -m pytest` and `python -m unittest`: the `program` is the interpreter, and `words` what it is given. PURE. */
const pythonTests: Recognised = (program, words) => {
  const at = words.indexOf("-m");
  return PYTHON.test(program) && at !== -1 && PYTHON_TESTS.has(words[at + 1] ?? "");
};

const nodeTest: Recognised = (program, words) => program === "node" && nodeOptions(words).includes("--test");

/** `atomaut break-check`: the `program` by that name, or `node` with `bin.ts` among its `words`, as break-check starts itself again. PURE. */
const breakCheck: Recognised = (program, words) => {
  if (program === "atomaut" || program === "agent-org") return words[0] === BREAK_CHECK;
  const at = words.findIndex((word) => BIN.test(word));
  return program === "node" && at !== -1 && words[at + 1] === BREAK_CHECK;
};

/** Whether the command of `argv` is a break check. PURE. */
export const isBreakCheck = (argv: readonly string[]): boolean => isRead(argv, [breakCheck]);

/** Whether the command of `argv` is the changed-files check that runs its stages. PURE. */
export const isChangedCheck = (argv: readonly string[]): boolean => isRead(argv, [changedCheck]);

/** Whether one of `recognised` picks the command of `argv`, read through what stands in front of it. PURE. */
function isRead(argv: readonly string[], recognised: readonly Recognised[]): boolean {
  const [path, ...words] = pastWrappers(argv) ?? [];
  if (path === undefined) return false;
  const program = basename(path);
  return recognised.some((each) => each(program, words));
}

const YIELDING: readonly Recognised[] = [packageScript, changedCheck, testRunner, pythonTests, nodeTest, breakCheck];

/** Whether the command of `argv`, read through what stands in front of it, is a check that yields. PURE. */
export const isYielding = (argv: readonly string[]): boolean => isRead(argv, YIELDING);
