// @ts-check
/** module: the scripted workers: what they do in herdr and in their ticket folders */
import { appendFileSync, existsSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { herdrName } from "../../pool/pool.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import type { Commit, QueueHold, Reply, TurnEnd, WorkersInput } from "../fixture-instance.types.ts";

/** The plan a scripted planner writes. */
const PLAN = ["# Fixture plan", "", "## Approach", "", "Make the change.", "", "## Done-when", "", "* The tests pass.", ""].join("\n");

/** What Claude Code writes when the provider is overloaded, after its own retries. */
const OVERLOADED: Reply = { text: "API Error: 529 Overloaded", error: "server_error", apiErrorStatus: 529 };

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
  const turns = turnsOf(input);
  return { ...turns, ...plansOf(input, turns.finish), ...commitsOf(input), ...modelOf(input), ...faultsOf(input) };
}

/**
 * A worker's turns. Claude Code writes its transcript from a turn's first line, so `working` writes one.
 * @param input what the workers work with
 */
function turnsOf(input: WorkersInput) {
  const outcomes = new Map<string, Set<string>>();
  const working = (key: string): void => {
    say(input, key, { type: "user", text: "fault-injection fixture: the turn began" });
    input.herdr.status.set(herdrName(key), "working");
  };
  const finish = (key: string, outcome: Readonly<Record<string, unknown>>): void => {
    outcomes.set(key, (outcomes.get(key) ?? new Set()).add(String(outcome.kind)));
    finishRun(input, key, outcome);
  };
  return { working, finish, outcomes };
}

/**
 * A planner's turn ends with its plan written.
 * @param input what the workers work with
 * @param finish how a turn ends on an outcome
 */
function plansOf(input: WorkersInput, finish: TurnEnd) {
  return {
    plan: (key: string): void => {
      writePlan(input, key);
      finish(key, { kind: "planned" });
    },
  };
}

/**
 * A planner's plan, as a file in its ticket's folder.
 * @param input what the workers work with
 * @param input.settings the ticket settings, which locate the ticket's folder
 * @param key the ticket planned
 */
function writePlan({ settings }: WorkersInput, key: string): void {
  const directory = join(ticketDirectory(settings, key), "plan");
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, `${key}-0001-plan-fixture.md`), PLAN);
}

/**
 * A worker's commits: each a file in its run's folder, which stands in for its worktree.
 * @param input what the workers work with
 */
function commitsOf(input: WorkersInput) {
  const made: Commit[] = [];
  return {
    commit: (key: string): void => { made.push(commitIn(input, key, made.length + 1)); },
    commits: () => made.map(({ key, name, path }) => ({ key, name, isKept: existsSync(path) })),
  };
}

/**
 * What the model provider does to a worker's turn, and what the board then says to it: a turn it does not answer is written into the transcript and leaves the agent idle, with no outcome.
 * @param input what the workers work with
 */
function modelOf(input: WorkersInput) {
  return {
    modelFails: (key: string, failure: Reply = OVERLOADED): void => endTurn(input, key, { ...failure, isApiErrorMessage: true }),
    modelAnswers: (key: string): void => say(input, key, { text: "fault-injection fixture: the model answered" }),
    promptCount: (key: string): number => input.herdr.prompts.get(paneOfKey(input.hold, key) ?? "")?.length ?? 0,
    prompted: (): string[] => promptedKeys(input),
  };
}

/**
 * The deaths a scenario deals: one worker's process with its workspace, and herdr's server, which its service starts again.
 * @param input what the workers work with
 */
function faultsOf(input: WorkersInput) {
  return {
    killWorker: (key: string): void => input.herdr.killWorker(herdrName(key)),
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

function commitIn({ settings }: WorkersInput, key: string, number: number): Commit {
  const directory = ticketDirectory(settings, key);
  const name = `commit-${number}`;
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, name), name);
  return { key, name, path: join(directory, name) };
}

function endTurn(input: WorkersInput, key: string, reply: Reply): void {
  say(input, key, reply);
  input.herdr.status.set(herdrName(key), "idle");
}

/**
 * Appends a reply to the transcript of a worker's Claude session, as herdr names it, stamped with the fixture's time.
 * @param input the fixture's directory and clock
 * @param input.dir the directory the transcripts are under
 * @param input.clock the fixture's clock
 * @param key the ticket of the worker
 * @param reply the reply, with what marks a failed request (`failure`)
 * @param reply.text its words
 * @param reply.type who said them
 */
function say({ dir, clock }: WorkersInput, key: string, { text, type = "assistant", ...failure }: Reply): void {
  const project = join(dir, "transcripts", "fixture-project");
  mkdirSync(project, { recursive: true });
  const entry = { type, timestamp: new Date(clock.now).toISOString(), ...failure, message: { content: [{ type: "text", text }] } };
  appendFileSync(join(project, `session-${herdrName(key)}.jsonl`), `${JSON.stringify(entry)}\n`);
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
