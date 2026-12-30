/** The faults that an earlier run settled, by its journal. */
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";

import { ticketStateDirectoryOf } from "../../ticket-mode/jobserver/ticket-state-directory.ts";
import { makeCopy, makeRunDirectory, treeOfCopy } from "../copies/copies.ts";
import type { CopyTrial, Remaining } from "../in-copies.types.ts";
import type { Fault, Tried } from "../index.types.ts";
import type { BreakCheckDependencies, Found } from "../index/command.types.ts";
import type { Journal } from "../index/journal.types.ts";
import { openJournal } from "../journal.ts";

const JOURNALS = "break-check";

/** The faults of `found` that an earlier run settled, with what each came to. It copies the checkout to tell, by `dependencies`, whether anything changed since, and runs nothing. */
export async function settledBefore(dependencies: BreakCheckDependencies, found: Found): Promise<Tried[]> {
  const directory = await makeRunDirectory();
  try {
    return await keptIn(dependencies, found, join(directory, "copy-0"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function keptIn(dependencies: BreakCheckDependencies, found: Found, copy: string): Promise<Tried[]> {
  await makeCopy(found.root, copy, { ...found, linked: { packages: [], paths: [] } });
  return keptOf(await journalOf(dependencies, found, copy), found.faults);
}

/** What the journal of the `plan`, whose tree the copy `first` holds, leaves to be tried; `dependencies` says where the journal is. */
export async function remainingOf({ dependencies, plan }: CopyTrial, first: string): Promise<Remaining> {
  const journal = await journalOf(dependencies, plan, first);
  const before = keptOf(journal, plan.faults);
  const settled = new Set(before.map(({ fault }) => fault));
  return { journal, before, left: plan.faults.filter((fault) => !settled.has(fault)) };
}

const keptOf = (journal: Journal, faults: readonly Fault[]): Tried[] => faults.flatMap((fault) => {
  const outcome = journal.outcomeOf(fault);
  return outcome === undefined ? [] : { fault, outcome };
});

/** The journal of the trial of `found`, whose tree `copy` holds, in the state directory `environment` names. */
async function journalOf({ environment }: BreakCheckDependencies, found: Found, copy: string): Promise<Journal> {
  const { root, folder, selector, options } = found;
  const { command, reportName, memoryBytes, isFresh } = options;
  const parts = { root, tree: await treeOfCopy(copy), folder, command, selector: await selectorText(selector), reportName, links: found.linked.paths, memoryBytes };
  return openJournal(join(ticketStateDirectoryOf(environment), JOURNALS), parts, { isFresh });
}

/** The path `selector` and what it says, so that an edit to one outside the checkout starts afresh too. */
const selectorText = async (selector: string | null): Promise<string | null> => (selector === null ? null : `${selector}\n${await readFile(selector, "utf8")}`);
