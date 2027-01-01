/**
 * The merge queue, simulated (HEY-643), on its own clock. It runs one candidate at a time, writes every decision to a log, and keeps nothing else that a restart could not lose: a run under way is all it holds in memory. Nothing here reaches a code host.
 */
import { decide } from "./decide.ts";
import { waitingOf } from "./groups.ts";
import { candidateNamed, landingRefusal } from "./landing.ts";
import { ProcessDiedError } from "./process-died.ts";
import type { Candidate, Decision, Entry, Facts, Happening, Immediate, LandingRule, Running, Scenario, Simulation, ToDo, Trial, World } from "./simulator.types.ts";
import { unstartedRuns, verdictOf } from "./verdict.ts";
import { outcomeOf, SimulatedHost } from "./world.ts";

/** Longer than a queue of a few changes needs, and what each change adds to it: a queue that reaches it is deciding the same thing over and over. */
const LOG_LIMIT = 2000;
const LOG_LIMIT_EACH = 50;

/** Run `scenario` until nothing is left to do or to happen, cut and judged as `trial` says. */
export const simulate = (scenario: Scenario, trial: Trial = {}): Simulation => new SimulatedQueue(scenario, trial).run();

class SimulatedQueue {
  private readonly scenario: Scenario;
  private readonly rule: LandingRule;
  private readonly restartAfter: ReadonlySet<number>;
  private readonly world: SimulatedHost;
  private readonly log: Entry[] = [];
  private happenings: Happening[];
  private running: Running | null = null;
  private clock = 0;
  private runnerMinutes = 0;
  private writes = 0;

  constructor(scenario: Scenario, { rule = landingRefusal, restartAfter = [] }: Trial) {
    this.scenario = scenario;
    this.rule = rule;
    this.restartAfter = new Set(restartAfter);
    this.world = new SimulatedHost(scenario);
    this.happenings = (scenario.happenings ?? []).toSorted((one, two) => one.at - two.at);
  }

  run(): Simulation {
    const limit = LOG_LIMIT + LOG_LIMIT_EACH * this.scenario.pulls.length;
    while (this.advanceOrRestart()) {
      if (this.log.length > limit) throw new Error(`the queue wrote more than ${limit} entries`);
    }
    const { world, log, runnerMinutes, clock, writes } = this;
    return { log, landed: world.landed, waiting: waitingOf(this.facts()), runnerMinutes, minutes: clock, writes };
  }

  private facts(): Facts {
    return { world: this.world, log: this.log, required: this.scenario.required, groupSize: this.scenario.groupSize };
  }

  private advanceOrRestart(): boolean {
    try {
      return this.advance();
    } catch (error) {
      return this.recover(error);
    }
  }

  /** Restart after `error`, when it is the process dying; any other is thrown on. */
  private recover(error: unknown): true {
    if (!(error instanceof ProcessDiedError)) throw error;
    this.restart();
    return true;
  }

  /** Take one step; false when there is none left. */
  private advance(): boolean {
    this.applyDue();
    if (this.running !== null) {
      this.waitFor(this.running);
      return true;
    }
    const action = decide(this.facts());
    if (action.kind === "idle") return this.waitForNext();
    this.perform(action);
    return true;
  }

  private applyDue(): void {
    while (this.happenings.length > 0 && this.happenings[0].at <= this.clock) this.applyNext();
  }

  private applyNext(): void {
    const [happening, ...later] = this.happenings;
    this.happenings = later;
    if (happening.kind === "restart") this.restart();
    else this.world.happen(happening);
  }

  /** Move the clock to the end of `running`, or to what happens before it. */
  private waitFor(running: Running): void {
    const next = this.happenings.at(0)?.at;
    if (next !== undefined && next < running.endsAt) {
      this.clock = next;
      return;
    }
    this.clock = running.endsAt;
    this.finish(running);
  }

  /** Move the clock to what happens next; false when nothing does. */
  private waitForNext(): boolean {
    const next = this.happenings.at(0)?.at;
    this.clock = next ?? this.clock;
    return next !== undefined;
  }

  /** Forget what was in memory. A run under way is lost, and the minutes it had used are still paid for. */
  private restart(): void {
    const { running, clock } = this;
    if (running !== null) this.runnerMinutes += running.cells.reduce((sum, { minutes }) => sum + Math.min(minutes, clock - running.startedAt), 0);
    this.running = null;
    this.log.push({ kind: "restarted", at: clock });
  }

  private perform(action: ToDo): void {
    if (action.kind === "run") this.start(action.candidate, action);
    else this.settle(action);
  }

  /** Do an `action` that takes no time. */
  private settle(action: Immediate): void {
    switch (action.kind) {
      case "land": { this.attemptLanding(action.id); break; }
      case "close": { this.close(action.id); break; }
      default: { this.write(action.decision); }
    }
  }

  /** Start `candidate` on `cells`, for `purpose`. */
  private start(candidate: Candidate, { cells, purpose }: Pick<Running, "cells" | "purpose">): void {
    const run = this.log.filter((entry) => entry.kind === "run" && entry.candidate.id === candidate.id).length;
    const endsAt = this.clock + Math.max(...cells.map(({ minutes }) => minutes));
    const commits = commitsOf(this.world, candidate);
    this.running = { candidate, cells, purpose, run, startedAt: this.clock, endsAt, commits };
    this.write({ kind: "run", candidate, cells });
  }

  /** Record what `running` found. A group that passed is put to the landing rule at once, whatever has happened meanwhile: the rule judges that. */
  private finish(running: Running): void {
    const { candidate, cells, purpose } = running;
    this.running = null;
    this.runnerMinutes += cells.reduce((sum, { minutes }) => sum + minutes, 0);
    this.record(running);
    if (purpose === "group" && verdictOf(this.log, candidate, this.scenario.required).kind === "passed") this.attemptLanding(candidate.id);
  }

  private record({ candidate, cells, run, commits }: Running): void {
    const earlier = unstartedRuns(this.log, candidate.id);
    for (const cell of cells) {
      const outcome = outcomeOf(this.scenario, { commits, cell, earlier });
      this.write({ kind: "result", id: candidate.id, run, check: cell.check, platform: cell.platform, outcome });
    }
  }

  /** The one way a commit lands: say so, ask the rule about `id`, move the branch, and say it is done. */
  private attemptLanding(id: string): void {
    this.write({ kind: "landing", id });
    const candidate = candidateNamed(this.facts(), id);
    const reason = this.rule(id, this.facts());
    if (reason !== null || candidate === null) {
      this.write({ kind: "refused", id, reason: reason ?? "no run of it is recorded" });
      return;
    }
    this.world.land(candidate, this.clock);
    this.cut();
    this.write({ kind: "landed", id });
  }

  /** A landing of `id` whose result was not recorded is looked up on the code host, never made again. */
  private close(id: string): void {
    const hasLanded = this.world.landed.some((landing) => landing.id === id);
    this.write(hasLanded ? { kind: "landed", id } : { kind: "refused", id, reason: "the queue stopped before it landed" });
  }

  private write(decision: Decision): void {
    this.log.push({ ...decision, at: this.clock });
    this.cut();
  }

  /** A point a restart can cut: after anything durable is written. */
  private cut(): void {
    this.writes += 1;
    if (this.restartAfter.has(this.writes)) throw new ProcessDiedError();
  }
}

/** The commits the branch of `target` would hold with `members`: those under its base in `contents`, then their heads. PURE. */
const commitsOf = ({ contents }: World, { target, members }: Candidate): string[] => [...contents[target], ...members.map(({ head }) => head)];
