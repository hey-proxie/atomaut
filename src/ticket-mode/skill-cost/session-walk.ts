/**
 * One walk of a session's events: which span each turn was made in, what the span held then, and the Stop hooks' firings.
 * A span starts with the turn that called its skill and ends at the next skill call, a push, a new prompt or the session's end; `grilling` and `domain-modeling` called inside `create-ticket` do not end it.
 */
import type { Turn } from "../outcomes/index.types.ts";
import type { OpenSpan, Placed, ToolEvent, Waiting } from "./session-walk.types.ts";
import type { Before, StopFiring } from "./skill-cost.types.ts";
import { canWrite, isEdit, isPush, isTestRun } from "./tool-kinds.ts";
import type { TranscriptEvent } from "./transcript-events.types.ts";
import { contextOf } from "./units.ts";

export const REVIEW = "clean-code-review";
const INSIDE_CREATE_TICKET: ReadonlySet<string> = new Set(["grilling", "domain-modeling"]);

export class Walk {
  readonly placed: Placed[] = [];
  readonly spans: OpenSpan[] = [];
  readonly stops: StopFiring[] = [];
  readonly #turns: ReadonlyMap<string, Turn>;
  readonly #byCall = new Map<string, OpenSpan>();
  readonly #loaded = new Map<string, number>();
  #compactions = 0;
  #open: OpenSpan | undefined;
  #sinceReview: Before = "none";
  #waiting: Waiting | undefined;

  /** The session's `turns`, by message id. */
  constructor(turns: ReadonlyMap<string, Turn>) {
    this.#turns = turns;
  }

  take(event: TranscriptEvent): void {
    switch (event.kind) {
      case "turn": { this.#turn(this.#turns.get(event.id) as Turn); break; }
      case "tool": { this.#tool(event); break; }
      case "prompt": { this.#prompt(event.tokens); break; }
      case "notice": { this.#input(event.tokens); break; }
      case "compaction": { this.#compactions += 1; break; }
      case "skillText": { this.#load(this.#byCall.get(event.callId), event.tokens); break; }
      case "skillFile": { this.#load(this.#open, event.tokens); break; }
      default: { this.#stop(event); }
    }
  }

  #turn(turn: Turn): void {
    this.#settle(turn);
    const { instructions = 0, isFixing = false } = this.#open ?? {};
    this.placed.push({ turn, span: this.#open, instructions, isFixing, compactions: this.#compactions });
  }

  /** Says what `turn`, the one after a Stop firing, gained. */
  #settle(turn: Turn): void {
    if (this.#waiting === undefined) return;
    const { stop, after, input } = this.#waiting;
    stop.added = contextOf(turn.tokens) - contextOf(after.tokens) - after.tokens.output - input;
    this.#waiting = undefined;
  }

  #prompt(tokens: number): void {
    this.#close(this.placed.at(-1)?.turn.at);
    this.#input(tokens);
  }

  /** New input after a Stop firing: its estimated `tokens` are not the hook's. */
  #input(tokens: number): void {
    if (this.#waiting !== undefined) this.#waiting.input += tokens;
  }

  #stop({ isSentBack, hooks }: Pick<StopFiring, "isSentBack" | "hooks">): void {
    const stop: StopFiring = { isSentBack, hooks };
    this.stops.push(stop);
    const after = this.placed.at(-1)?.turn;
    this.#waiting = after === undefined ? undefined : { stop, after, input: 0 };
  }

  #tool(event: ToolEvent): void {
    const { name, input, at } = event;
    if (name === "Skill") this.#skill(event);
    else if (isPush(name, input)) this.#close(at);
    else if (isEdit(name, input)) this.#edit();
    else if (isTestRun(name, input)) this.#fix();
    else if (canWrite(name, input) && this.#sinceReview === "none") this.#sinceReview = "shell";
  }

  #edit(): void {
    this.#sinceReview = "change";
    this.#fix();
  }

  #fix(): void {
    if (this.#open !== undefined) this.#open.isFixing = true;
  }

  #skill({ id, input, at }: ToolEvent): void {
    const skill = String(input.skill ?? input.name ?? "").replace(/^\//, "").split(":").at(-1) as string;
    const host = this.#open?.skill === "create-ticket" && INSIDE_CREATE_TICKET.has(skill) ? this.#open : undefined;
    const span = this.#newSpan(skill, at);
    this.#byCall.set(id, span);
    if (host === undefined) this.#openSpan(span, at);
    else Object.assign(span, { isNested: true, host });
  }

  #openSpan(span: OpenSpan, at: number): void {
    this.#close(at);
    this.#open = span;
    this.#takeCallingTurn(span);
  }

  #newSpan(skill: string, at: number): OpenSpan {
    const nth = this.spans.filter((each) => each.skill === skill).length + 1;
    const span: OpenSpan = { skill, nth, from: at, to: Infinity, instructions: 0, held: this.#loaded.get(skill) ?? 0, isFixing: false };
    if (skill === REVIEW) this.#review(span);
    this.spans.push(span);
    return span;
  }

  /** A later review `span` says what stood before it, and the count starts again. */
  #review(span: OpenSpan): void {
    if (span.nth > 1) Object.assign(span, { before: this.#sinceReview });
    this.#sinceReview = "none";
  }

  /** The turn that made the call is the first of `span`: it was written before the call was. */
  #takeCallingTurn(span: OpenSpan): void {
    const calling = this.placed.at(-1);
    if (calling === undefined) return;
    Object.assign(calling, { span, isFixing: false });
    Object.assign(span, { from: calling.turn.at });
  }

  #load(span: OpenSpan | undefined, tokens: number): void {
    for (const each of [span, span?.host]) this.#grow(each, tokens);
  }

  #grow(span: OpenSpan | undefined, tokens: number): void {
    if (span === undefined) return;
    Object.assign(span, { instructions: span.instructions + tokens });
    this.#loaded.set(span.skill, (this.#loaded.get(span.skill) ?? 0) + tokens);
  }

  #close(at = Infinity): void {
    if (this.#open !== undefined) this.#open.to = at;
    this.#open = undefined;
  }
}
