/** The tests of a trial: what the checkout's selector or the given command says of the faults' files, and the faults outside it. */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { present } from "../../lib/present.ts";
import type { Fault, Selection } from "../index.types.ts";
import type { Options, Plan } from "../index/command.types.ts";
import type { ScopeName } from "../index/runner.types.ts";
import { WHOLE_COMMAND } from "../one-run/output-verdict.ts";

const MOST_OUTPUT = 64 * 1024 * 1024;
const OUTSIDE_SELECTION = "it is outside this repository's test selection: give the test command after `--`";

/** The selection of the command `options` give: it reaches every file of the `faults`, as one entry. */
export function wholeCommandOf({ options, faults }: Plan): Selection {
  const { command, reportName } = options;
  const files = Object.fromEntries(faults.map(({ file }) => [file, [{ test: WHOLE_COMMAND, distance: 0 }]]));
  return { command: present(command, "the test command given after `--`"), bailArguments: [], reportName: reportName ?? "", files, isWholeCommand: true, isByExitCode: reportName === null };
}

/** What the checkout at `root` says, by its own `selector`, of the files of `faults`. */
export async function selectionOf({ root, faults }: Plan, selector: string): Promise<Selection> {
  const files = [...new Set(faults.map((fault) => fault.file))];
  const { stdout } = await promisify(execFile)(process.execPath, [selector, root, ...files], { maxBuffer: MOST_OUTPUT });
  return JSON.parse(stdout) as Selection;
}

/** `faults` for a selector's selection of `files`: the worker's own, which `faultsFile` names, all get a row, so one outside the selection is `not-run`. */
export function withinSelection(faults: readonly Fault[], { files }: Selection, { faultsFile }: Options): readonly Fault[] {
  if (faultsFile === null) return faults;
  return faults.map((fault) => (files[fault.file] === undefined ? { ...fault, unrunnable: fault.unrunnable ?? OUTSIDE_SELECTION } : fault));
}

/** What the reader has to know beside the table: how the run went, which `scopeName` says, and the files of `faults` that are not among `files`. */
export function notesOf(scopeName: ScopeName | null, faults: readonly Fault[], { files }: Selection): string[] {
  const tried = faults.filter((fault) => fault.unrunnable === undefined);
  const outside = [...new Set(tried.map((fault) => fault.file).filter((file) => files[file] === undefined))];
  return [
    ...(scopeName === null ? ["No systemd scope can be made here: one fault at a time, with its memory and time watched."] : []),
    ...(outside.length === 0 ? [] : [`Not tried, outside this repository's test selection: ${outside.join(", ")}.`]),
  ];
}
