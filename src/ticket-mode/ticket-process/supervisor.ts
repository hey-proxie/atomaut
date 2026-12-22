// @ts-check
/**
 * What the supervisor of a ticket process decides (HEY-261): it starts the command, looks at its health, starts it again when it fails, and ends it at its limit. `supervise-main.ts` is the program systemd runs, with the machine's own seams.
 *
 * THE SUPERVISOR HOLDS THE LIMIT AND THE TRIES, not systemd and not the board, so both hold while the board is down. On 2026-12-22 a unit with systemd's own `Restart=` started 164 times against a port in use.
 *
 * A FAILURE is an exit other than 0, a signal, a port in use before a try, or failed health checks in a row. After the first start and one retry for each of `retryAfterMs` it is over. A command that ran healthy for `resetAfterMs` starts its count
 * again. An exit of 0 is the command's own end, and is not retried.
 */
import type { ProcessSpec, ProcessState } from "./record.ts";

/** The times the supervisor works by. A test gives short ones. */
export type Timing = Readonly<{ retryAfterMs: readonly number[]; resetAfterMs: number; healthAfterMs: number; healthEveryMs: number; healthFailures: number }>;

export const TIMING: Timing = { retryAfterMs: [1_000, 5_000, 15_000], resetAfterMs: 10 * 60_000, healthAfterMs: 60_000, healthEveryMs: 30_000, healthFailures: 3 };

/** How a command ended: `isClean` for an exit of 0, and what is said of it. */
export type Exit = Readonly<{ isClean: boolean; detail: string }>;

/** The command, once started. */
export type Child = Readonly<{
  /** How it ended, or null when it still runs after `ms`. */
  exitWithin: (ms: number) => Promise<Exit | null>;
  /** End it and everything it started, and wait until they have. */
  end: () => Promise<void>;
}>;

/** What the supervisor does on the machine. */
export type SupervisorSeams = Readonly<{
  now: () => number;
  wait: (ms: number) => Promise<void>;
  start: () => Child;
  portProblem: (port: number) => Promise<string | null>;
  isHealthy: (address: string) => Promise<boolean>;
  /** Keep how the process is now. */
  tell: (state: Pick<ProcessState, "status" | "failures" | "detail">) => void;
}>;

/** How one try came out. */
type Try = Readonly<{ kind: "ended" | "failed" | "limit"; detail: string }>;

/** Run the command of `spec` to its end over `seams`, by `timing`. The last state told says how it ended. */
export async function supervise(spec: ProcessSpec, seams: SupervisorSeams, timing: Timing = TIMING): Promise<void> {
  const supervision = new Supervision(spec, seams, timing);
  let isGoingOn = true;
  while (isGoingOn) isGoingOn = await supervision.takeTurn();
}

/** One process under supervision: its failures so far, and what the try under way has shown. */
class Supervision {
  readonly #spec: ProcessSpec;
  readonly #seams: SupervisorSeams;
  readonly #timing: Timing;
  #failures = 0;
  /** When the next health check is due. */
  #nextHealth = Infinity;
  /** The health checks that failed in a row. */
  #unhealthy = 0;
  #healthySince = 0;
  /** Whether this try ran healthy long enough for the failures before it to be forgotten. */
  #isProven = false;

  constructor(spec: ProcessSpec, seams: SupervisorSeams, timing: Timing) {
    this.#spec = spec;
    this.#seams = seams;
    this.#timing = timing;
  }

  /** Try the command once, tell how that came out, and wait when another try is due; answers whether one is. */
  async takeTurn(): Promise<boolean> {
    const { kind, detail } = await this.#try();
    if (kind === "failed") this.#failures += 1;
    const pause = kind === "failed" ? this.#timing.retryAfterMs[this.#failures - 1] : undefined;
    this.#tell(pause === undefined ? kind : "retrying", detail);
    if (pause !== undefined) await this.#seams.wait(Math.min(pause, this.#timeLeft()));
    return pause !== undefined;
  }

  #tell(status: ProcessState["status"], detail = ""): void {
    this.#seams.tell({ status, failures: this.#failures, detail });
  }

  #timeLeft(): number {
    return Math.max(0, this.#spec.deadline - this.#seams.now());
  }

  /** Start the command and watch it until it ends or is ended. A port in use is a failed try, and starts nothing. */
  async #try(): Promise<Try> {
    if (this.#timeLeft() === 0) return { kind: "limit", detail: "" };
    const problem = await this.#portProblem();
    if (problem !== null) return { kind: "failed", detail: problem };
    const child = this.#seams.start();
    this.#beginWatch();
    this.#tell("running");
    const tried = await this.#watch(child);
    await child.end();
    return tried;
  }

  /** Why a port cannot be bound now, or null when each can. */
  async #portProblem(): Promise<string | null> {
    const problems = await Promise.all(this.#spec.ports.map((port) => this.#seams.portProblem(port)));
    return problems.find((problem) => problem !== null) ?? null;
  }

  #beginWatch(): void {
    const began = this.#seams.now();
    this.#nextHealth = this.#spec.health === null ? Infinity : began + this.#timing.healthAfterMs;
    this.#unhealthy = 0;
    this.#healthySince = began;
    this.#isProven = false;
  }

  /** Look at `child` whenever something is due, until it ends, its limit passes or its health fails. */
  async #watch(child: Child): Promise<Try> {
    let tried: Try | null = null;
    while (tried === null) tried = await this.#look(child);
    return tried;
  }

  /** Wait for `child` until the next thing is due, and judge it; null when it runs on. */
  async #look(child: Child): Promise<Try | null> {
    const exit = await child.exitWithin(Math.max(0, this.#nextLook() - this.#seams.now()));
    this.#noteProven();
    if (exit !== null) return { kind: exit.isClean ? "ended" : "failed", detail: exit.detail };
    if (this.#timeLeft() === 0) return { kind: "limit", detail: "" };
    await this.#checkHealth();
    return this.#unhealthy < this.#timing.healthFailures ? null : { kind: "failed", detail: `${this.#unhealthy} health checks failed in a row` };
  }

  /** When something is next due: the limit, a health check, or the end of the time that proves the command, whichever is first. */
  #nextLook(): number {
    const provenAt = this.#isProven || this.#unhealthy > 0 ? Infinity : this.#healthySince + this.#timing.resetAfterMs;
    return Math.min(this.#spec.deadline, this.#nextHealth, provenAt);
  }

  /** Forget the failures before this try once it has been healthy long enough. */
  #noteProven(): void {
    if (this.#isProven || this.#unhealthy > 0 || this.#seams.now() - this.#healthySince < this.#timing.resetAfterMs) return;
    this.#isProven = true;
    this.#failures = 0;
    this.#tell("running");
  }

  /** Make the health check when it is due, and count it. */
  async #checkHealth(): Promise<void> {
    if (this.#spec.health === null || this.#seams.now() < this.#nextHealth) return;
    const isWell = await this.#seams.isHealthy(this.#spec.health);
    this.#nextHealth = this.#seams.now() + this.#timing.healthEveryMs;
    if (isWell && this.#unhealthy > 0) this.#healthySince = this.#seams.now();
    this.#unhealthy = isWell ? 0 : this.#unhealthy + 1;
  }
}
