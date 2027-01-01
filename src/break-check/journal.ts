/**
 * The faults a run has settled, one JSON line each, so that a second run of the same trial goes on where the first was stopped. It is in the tool's state directory, never in the checkout. Its name is a hash
 * of everything a verdict depends on: after any change to a source or a test, an old verdict may be wrong.
 */
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";

import { attempt, attemptAsync } from "../lib/attempt.ts";
import type { Fault, Outcome } from "./index.types.ts";
import type { Append, Journal, JournalLine, JournalParts, Opening } from "./index/journal.types.ts";

const KEPT_DAYS = 7;
const MS_PER_DAY = 86_400_000;
/** A `not-run` or `partial` fault is tried again, and `no-test` needs no run. */
const KEPT: ReadonlySet<Outcome["kind"]> = new Set(["caught", "limit", "not-caught"]);

const identityOf = ({ file, start, end, text }: Fault): string => JSON.stringify([file, start, end, text]);

export const journalName = ({ root, tree, folder, command, selector, reportName, links, memoryBytes }: JournalParts): string =>
  `${createHash("sha256").update(JSON.stringify([root, tree, folder, command, selector, reportName, links, memoryBytes])).digest("hex")}.jsonl`;

/** The journal of the trial of `parts` under `directory`. With `isFresh`, what it held is removed. Journals nobody wrote for a week are removed too. */
export async function openJournal(directory: string, parts: JournalParts, { isFresh }: Opening): Promise<Journal> {
  await mkdir(directory, { recursive: true });
  await removeOld(directory);
  const path = join(directory, journalName(parts));
  if (isFresh) await rm(path, { force: true });
  return journalAt(path);
}

/** The journal in the file at `path`. A line a kill tore is ended before the next one is written. */
function journalAt(path: string): Journal {
  const read = attempt(() => readFileSync(path, "utf8"));
  const text = read.ok ? read.value : "";
  const kept = keptIn(text);
  const append = appenderTo(path, text === "" || text.endsWith("\n") ? "" : "\n");
  return {
    outcomeOf: (fault) => kept.get(identityOf(fault)),
    keep: ({ fault, outcome }) => {
      if (KEPT.has(outcome.kind)) append(JSON.stringify({ fault: identityOf(fault), outcome }));
    },
  };
}

/** Append lines to the file at `path`, `lead` before the first. */
function appenderTo(path: string, lead: string): Append {
  let before = lead;
  return (line) => {
    appendFileSync(path, `${before}${line}\n`);
    before = "";
  };
}

/** The outcomes of the lines of `text`; a line that was torn by a kill is ignored. */
function keptIn(text: string): Map<string, Outcome> {
  const lines = text.split("\n").map((line) => attempt(() => JSON.parse(line) as JournalLine));
  return new Map(lines.flatMap((line) => (line.ok && isWhole(line.value.outcome) ? [[line.value.fault, line.value.outcome] as const] : [])));
}

/** Whether `outcome` can be taken over: a `not-caught` one of an older journal does not say what was skipped, so its fault is tried again (HEY-671). */
const isWhole = (outcome: Outcome): boolean => outcome.kind !== "not-caught" || "already" in outcome;

async function removeOld(directory: string): Promise<void> {
  const names = await readdir(directory);
  await Promise.all(names.map((name) => attemptAsync(() => removeIfOld(join(directory, name)))));
}

async function removeIfOld(path: string): Promise<void> {
  const { mtimeMs } = await stat(path);
  if (Date.now() - mtimeMs > KEPT_DAYS * MS_PER_DAY) await rm(path, { force: true });
}
