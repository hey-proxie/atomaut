#!/usr/bin/env node
// @ts-check
/**
 * `atomaut ticket:card <KEY> [--json]`: print the status and the line the board shows on a ticket's card (HEY-15).
 *
 * A run cannot ask the board: its API answers only to the person's key, which the hook keeps from every run. So a check about what a card shows is answered from the board's saved queue, with the functions the page
 * draws a card with (`board-view/`), and a run reads the status and the line the person reads, but for what only the running board holds (`card-note.ts`). It calls no route, needs no key and writes nothing. Exit 0 with the card; exit 1 for a key the board holds
 * no run of, or for a host or queue file that cannot be read; exit 2 for wrong arguments.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { queueFileOf } from "../install/instance-queue.ts";
import { readQueueAt } from "./queue-store/read.ts";
import type { Queue } from "./queue/queue-entries-and-outcomes.ts";
import { hostSettingsOf } from "./worktree-command.ts";
import { cardNoteLines, NOTE_JOIN } from "./board-view/card-note.ts";
import { shownStatus } from "./board-view/pull-status-and-notes.ts";
import { listEntry } from "./queue-view/queue-view.ts";
import { RUN_STATUSES } from "./board-view/view-types-and-filters.ts";
import type { Card, CardPrinter, CardRequest, CardResult } from "./card-command.types.ts";

const USAGE = "usage: atomaut ticket:card <KEY> [--json]";

// eslint-disable-next-line unicorn/prefer-default-parameters -- a card's line is null for a card with none, which a default would not replace, so `??` stays
const asText: CardPrinter = ({ key, label, line }) => `${key}: ${label}\n${line ?? "(no line)"}`;
const asJson: CardPrinter = (card) => JSON.stringify(card);

/**
 * The command as `atomaut ticket:card` runs it, on the words `argv`: an unknown flag is refused, then its result is printed.
 * @param argv the command line's arguments, after the command's name
 */
export function runCommand(argv: string[]): void {
  refuseUnknownFlags(["--json"], { entry: import.meta.url, command: "atomaut ticket:card" });
  print(main(argv));
}

/**
 * Run the command on its arguments, for the board the environment names, at the time given.
 * @param argv the command line's arguments, after the command's name
 * @param environment the environment the board's host file is named in
 * @param now the time the card is read at, in ms since the epoch
 */
export function main(argv: readonly string[], environment: NodeJS.ProcessEnv = process.env, now: number = Date.now()): CardResult {
  const keys = argv.filter((argument) => !argument.startsWith("--"));
  return keys.length === 1 ? answer({ key: keys[0], render: argv.includes("--json") ? asJson : asText }, environment, now) : { code: 2, out: USAGE, refused: true };
}

/**
 * The answer to `request` at the time `now`. A host or queue file of the environment that cannot be read is said to be that: it is never a key the board does not hold.
 * @param request the ticket asked for, and how its card is printed
 * @param environment the environment the board's host file is named in
 * @param now the time the card is read at, in ms since the epoch
 */
function answer(request: CardRequest, environment: NodeJS.ProcessEnv, now: number): CardResult {
  try {
    return said(request, cardOf(boardQueue(environment), request.key, now));
  } catch (error) {
    return { code: 1, out: `ticket:card: ${(error as Error).message}`, refused: true };
  }
}

/** The `card` the board holds, printed as `request` asked, or that it holds none. PURE. */
function said(request: CardRequest, card: Card | null): CardResult {
  return card === null ? { code: 1, out: `${request.key}: not on the board` } : { code: 0, out: request.render(card) };
}

/**
 * The card of the newest run of `key` on `queue` at the time `now`, or null when the board holds none. It is drawn from each run as the page is sent it (`listEntry`), with the page's own functions: the status is
 * `shownStatus` (Publishing while a publish run posts it), the line is the card's note (`cardNoteLines`). PURE.
 */
export function cardOf(queue: Queue, key: string, now: number): Card | null {
  const entries = queue.entries.map((each) => listEntry(each));
  const entry = entries.findLast((candidate) => candidate.ticket.key === key);
  if (entry === undefined) return null;
  const status = shownStatus(entry, queue.publish, entries);
  const label = RUN_STATUSES.find((known) => known.status === status)?.label ?? status;
  const lines = cardNoteLines(entry, { queue: { entries, publish: queue.publish }, publisher: undefined, now });
  return { key, status, label, line: lines.length === 0 ? null : lines.join(NOTE_JOIN) };
}

/**
 * The queue of the board the environment names: its ticket host comes first, since the shell's profile may name another in `ATOMAUT_HOST`.
 * @param environment the environment the board's host file is named in
 */
function boardQueue(environment: NodeJS.ProcessEnv): Queue {
  const settings = hostSettingsOf(environment);
  return readQueueAt(queueFileOf(settings), settings.max);
}

/** Print the command's `result`, and set its exit code. */
function print(result: CardResult): void {
  (result.refused ? process.stderr : process.stdout).write(`${result.out}\n`);
  process.exitCode = result.code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) runCommand(process.argv.slice(2));
