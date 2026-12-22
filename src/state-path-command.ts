#!/usr/bin/env node
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- `packaging/bin-commands.test.ts` reads this header only from a line comment
// command: state:path -- print where one state entry lives on this host, for a process outside atomaut that must not spell the directory
/**
 * stdout is the path and a newline and nothing else, so a playbook uses it as it is. Nothing is created, and the path need not exist. A host file that
 * cannot be read or parsed is a non-zero exit with an empty stdout, never the default directory.
 * @module
 */
import { realpathSync } from "node:fs";
import { isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { stateEntryPath } from "./host-config.ts";
import { HOME_CHECKOUT, TICKET_ONLY_CHECKOUT } from "./project-config.ts";
import { readTicketSettings } from "./ticket-mode/settings.ts";

const USAGE = "usage: atomaut state:path <entry>   (one entry of the state directory, such as lab-jobs: a relative path with no `..`)";
const USAGE_EXIT = 2;

function main(argv: readonly string[]) {
  const entry = entryOf(argv);
  if (entry === null) return refuseUsage();
  process.stdout.write(`${pathOf(entry)}\n`);
}

function refuseUsage() {
  console.error(USAGE);
  process.exitCode = USAGE_EXIT;
}

/** The one entry `argv` names, or null when it is not exactly one relative path that stays in the state directory and is no flag. */
function entryOf(argv: readonly string[]): string | null {
  const [entry, ...rest] = argv;
  if (entry === undefined || rest.length > 0 || entry === "") return null;
  return entry.startsWith("-") || isAbsolute(entry) || entry.split("/").includes("..") ? null : entry;
}

/** `entry`'s path on this host. A ticket-only host's `stateDir` is read from its ticket settings, because `stateEntryPath` reads no declaration there. */
function pathOf(entry: string): string {
  return stateEntryPath(entry, HOME_CHECKOUT === TICKET_ONLY_CHECKOUT ? { host: readTicketSettings() } : {});
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main(process.argv.slice(2));
