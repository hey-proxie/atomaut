/** What `break-check` was asked. PURE. */
import { parseArgs } from "node:util";

import { attempt, messageOf } from "../lib/attempt.ts";
import { BYTES_PER_GB } from "../ticket-mode/jobserver/budget.ts";
import { parseSize } from "../ticket-mode/jobserver/budget-arguments.ts";
import type { Options } from "./index/command.types.ts";

const DEFAULT_MINUTES = 5;
/** A command may take a minute for each fault, and 5 minutes would stop most such runs early. */
const OWN_DEFAULT_MINUTES = 20;
const DEFAULT_MEMORY_BYTES = 4 * BYTES_PER_GB;
const TEXT = { type: "string" } as const;
const FLAGS = { base: TEXT, selector: TEXT, minutes: TEXT, memory: TEXT, faults: TEXT, report: TEXT, link: { type: "string", multiple: true }, fresh: { type: "boolean" } } as const;

/** Whether these ask for a form that needs no selector's test files: a `command`, or the worker's own faults in `faultsFile`. */
export const isOwnForm = ({ command, faultsFile }: Pick<Options, "command" | "faultsFile">): boolean => command !== null || faultsFile !== null;

/** The options of `argv`, or why they are none. Everything after the first `--` is the test command. */
export function optionsOf(argv: readonly string[]): Options | string {
  const split = argv.indexOf("--");
  const command = split === -1 ? null : argv.slice(split + 1);
  if (command?.length === 0) return "`--` needs the test command after it";
  const parsed = attempt(() => parseArgs({ args: argv.slice(0, split === -1 ? argv.length : split), options: FLAGS }));
  return parsed.ok ? checked(parsed.value.values, command) : messageOf(parsed.error);
}

type Values = ReturnType<typeof parseArgs<{ options: typeof FLAGS }>>["values"];

/** `values` and the `command` as options, or why they are none. */
function checked(values: Values, command: readonly string[] | null): Options | string {
  const { base = "origin/main", selector = null, faults = null, report = null, link = [], fresh = false } = values;
  const minutes = Number(values.minutes ?? (isOwnForm({ command, faultsFile: faults }) ? OWN_DEFAULT_MINUTES : DEFAULT_MINUTES));
  if (!(minutes > 0)) return "--minutes must be a number above 0";
  const memoryBytes = memoryOf(values.memory);
  if (memoryBytes === null) return "--memory must be a size, such as 4G or 512M";
  if (report !== null && command === null) return "--report needs a test command after `--`";
  return { base, selector, minutes, memoryBytes, command, faultsFile: faults, reportName: report, links: link, isFresh: fresh };
}

/** The bytes `memory` says, or the default, or null when it says no size above 0. */
function memoryOf(memory: string | undefined): number | null {
  const bytes = memory === undefined ? DEFAULT_MEMORY_BYTES : parseSize(memory);
  return bytes === null || bytes <= 0 ? null : bytes;
}
