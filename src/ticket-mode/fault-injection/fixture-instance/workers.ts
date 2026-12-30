// @ts-check
/** module: the scripted workers: what they do in herdr and in their ticket folders */
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { herdrName } from "../../pool/pool.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import type { QueueHold, WorkersInput } from "../fixture-instance.types.ts";

/**
 * What the scripted workers of `keys` do in herdr and in their ticket folders, and herdr's faults: its server killed, and its service starting again. A run's worker is scripted: `working` shows its agent at work, and `finish` writes its outcome file at the fixture's time and leaves its agent idle, as a worker that ends its turn does. The scenarios' crew resumes an interrupted worker only once the board has prompted it, so a run the board never prompts stays where it is.
 * @param input what the workers work with
 * @param input.keys the ticket keys the scripted workers serve
 * @param input.settings the ticket settings, which locate each key's ticket folder
 * @param input.herdr the herdr the workers' panes live in
 * @param input.clock the fixture's clock, which stamps the outcome files
 * @param input.hold the queue file held in memory, which locates each key's pane
 */
export function workersOf(input: WorkersInput) {
  return {
    working: (key: string): void => { input.herdr.status.set(herdrName(key), "working"); },
    finish: (key: string, outcome: Readonly<Record<string, unknown>>): void => finishRun(input, key, outcome),
    prompted: (): string[] => promptedKeys(input),
    killHerdr: (): void => input.herdr.kill(),
    restartHerdr: (): void => restartHerdrWith(input),
  };
}

function finishRun({ settings, herdr, clock }: WorkersInput, key: string, outcome: Readonly<Record<string, unknown>>): void {
  const file = join(ticketDirectory(settings, key), "outcome.json");
  mkdirSync(ticketDirectory(settings, key), { recursive: true });
  writeFileSync(file, JSON.stringify(outcome));
  utimesSync(file, new Date(clock.now), new Date(clock.now));
  herdr.status.set(herdrName(key), "idle");
}

function promptedKeys(input: WorkersInput): string[] {
  return input.keys.filter((key) => {
    const pane = paneOfKey(input.hold, key);
    return pane !== undefined && (input.herdr.prompts.get(pane) ?? []).length > 0;
  });
}

function restartHerdrWith(input: WorkersInput): void {
  input.herdr.prompts.clear();
  input.herdr.restart(panesOf(input));
}

function panesOf(input: WorkersInput): Map<string, string> {
  return new Map(input.keys.flatMap((key) => {
    const pane = paneOfKey(input.hold, key);
    return pane === undefined ? [] : [[herdrName(key), pane] as const];
  }));
}

function paneOfKey(hold: QueueHold, key: string): string | undefined {
  return hold.current.entries.find((one) => one.ticket.key === key)?.pane;
}
