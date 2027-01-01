/**
 * What a tool call means to the measure: a push that ends a skill's span, an edit or a test run that starts the fixing, and a shell command that may have changed a file. PURE.
 */
import { isHeldCommand } from "../hook/pre-pr-review.ts";

const EDIT_TOOLS: ReadonlySet<string> = new Set(["Edit", "Write", "NotebookEdit"]);
const CHECKOUT = "/tickets/worktrees/";
const TEST_RUN = /\b(?:npm|pnpm)\b[^\n;&|]*\b(?:test|check(?::changed)?|lint|typecheck)\b|\brstest\b|\bnode\s[^\n;&|]*--test\b|\bpytest\b|\bbats\s/;
const MAY_WRITE = /\bsed\s+-\S*i|(?<![&\d>=-])>{1,2}(?![&>=])(?!\s*["']?(?:\/dev\/null|\/tmp\/|\S*\/\.cache\/|\S*\/tickets\/(?!worktrees\/)))|\btee\b|\b(?:python3?|perl|patch|mv|cp|rm)\s|\bnode\s+-e\b|\bgit\s+(?:merge|rebase|checkout|restore|apply|cherry-pick|reset|revert|pull|stash)\b|--fix\b/;

/** The shell command of a call, from its tool's `name` and `input`; none for any other tool. */
const commandOf = (name: string, input: Record<string, unknown>): string => (name === "Bash" ? String(input.command ?? "") : "");

/** An edit of a checkout's file, by the call's `name` and `input`: a run's notes beside its outcome are not the code. */
export const isEdit = (name: string, input: Record<string, unknown>): boolean =>
  EDIT_TOOLS.has(name) && String(input.file_path ?? input.notebook_path ?? "").includes(CHECKOUT);

/** A push or a pull request, by the call's `name` and `input` and the reading the review gate holds them with. */
export const isPush = (name: string, input: Record<string, unknown>): boolean => isHeldCommand(commandOf(name, input));

/** A run of tests, a lint or a typecheck, by the call's `name` and `input`. */
export const isTestRun = (name: string, input: Record<string, unknown>): boolean => TEST_RUN.test(commandOf(name, input));

/** A shell command that may have changed a file, by the call's `name` and `input`. */
export const canWrite = (name: string, input: Record<string, unknown>): boolean => MAY_WRITE.test(commandOf(name, input));
