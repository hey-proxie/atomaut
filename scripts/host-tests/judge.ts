/** Whether a run of one host test file is green (HEY-474). A skip is red: on the runner it means the machine lacks something, which is how these tests went unrun without a word. */
import { basename } from "node:path";
import type { FileRun, TestEvent } from "./judge.types.ts";

/**
 * Everything wrong with the run, none for a green one.
 * @param run the file and what its run left
 * @param run.file the absolute path of the file
 * @param run.status the exit code of the run
 * @param run.events each test's end
 */
export function judgeRun({ file, status, events }: FileRun): string[] {
  const tests = events.filter((event) => event.type !== "suite" && !isFileItself(event, file));
  const findings = [
    ...events.filter((event) => event.outcome === "test:fail").map((event) => `failed: ${event.name}`),
    ...tests.filter(isNotRun).map((event) => `skipped: ${event.name} (${String(event.skip ?? event.todo)})`),
  ];
  if (status !== 0) findings.push(`the run ended with ${status === null ? "a signal" : `exit ${status}`}`);
  if (tests.every(isNotRun)) findings.push("no test ran");
  return findings.map((finding) => `${basename(file)}: ${finding}`);
}

const isNotRun = ({ skip, todo }: TestEvent): boolean => (skip !== undefined && skip !== false) || (todo !== undefined && todo !== false);

/** The runner reports a file with no test, or one that did not load, as a test at `nesting` 0 whose `name` is the path of the `file`. */
const isFileItself = ({ name, nesting }: TestEvent, file: string): boolean => nesting === 0 && name !== "" && file.endsWith(name) && name.includes(".test.");
