/**
 * Split out of `src/ticket-mode/settings.ts` so every part stays within 500 lines (max-lines burndown, module 42 declarations).,Moved: AutoAnswerSettings, DEFAULT_EVAL_TOKEN_CAP, DEFAULT_FILING_AFTER_HOURS, DEFAULT_FILING_DAILY_CAP, DEFAULT_IDLE_FILL, DEFAULT_OPERATOR, DEFAULT_OVERLAP_RESERVE_MINUTES, DEFAULT_STALL_TIMEOUT_HOURS, DenyRule, FilingSettings, IdleFillSettings, OperatorSettings, PickScope, Planner, Publisher, StallTimeoutHours, TicketSettings, Writer, ciLimitsOf, claimantOf, filingHours, filingOf, fleetCommandOf, idleFillOf, instanceIdOf, isObject, lessonsOf, nonNegativeInteger, operatorBlock, operatorBudget, operatorEnabled, operatorModel, operatorSettingsOf, positiveHours, positiveInteger, refuseMessagingOfAHostWithAProject, refuseUnlessRegularExpression, stallTimeoutOf, takenStatesOf, terminalTemplate, ticketsBlock, workerLimitsOf. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { type Preflight } from "./preflight.ts";
import { DEFAULT_CI_BUDGET_MINUTES } from "./ci-spend/budget.ts";
import { type Providers } from "./providers.ts";
import type { ReviewCommentMatcher } from "../plugins/contracts/review-comments.ts";
import { TicketSettingsRefusal } from "./settings-refusal.ts";
import { hasTicketOnlyShape } from "./ticket-only-shape.ts";
import { type PublishWhen } from "./board-view/publish-when.ts";
import { DEFAULT_FLEET_COMMAND } from "./wait-on/wait-read.ts";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** A command this machine's workers may not run: a regular expression matched against the whole Bash command, and the reason the worker is told. */
export type DenyRule = Readonly<{ pattern: string; reason: string }>;

export type TicketSettings = Readonly<{
  /**
   * Repository name -> its local checkout, as many as the machine has. The one part of the settings that changes after they are read: the board adds a repository it cloned on demand (A11-355), and no other
   * code writes it.
   */
  clones: Readonly<Record<string, string>>;
  max: number;
  /** The port this machine's instance (`ticket:serve`) listens on, on 127.0.0.1. */
  port: number;
  /** The port the board's page (`ticket:ui`) listens on, on 127.0.0.1. */
  uiPort: number;
  herdrSession: string;
  /** This instance's name: the holder its reviewers' claims on a pull request's head name (A11-149). `tickets.instance`, else the machine's host name. */
  instance: string;
  worktreeRoot: string;
  stateDir: string;
  /** The host's `binDir`, where the routing `gh` and the launcher `atomaut` are installed. A worker may not write them (A11-84). */
  binDir: string;
  /** A markdown file added to every worker's brief, or null. */
  brief: string | null;
  /** A markdown file added to every review run's brief, or null: how this machine's pull requests are checked and reviewed. */
  review: string | null;
  deny: readonly DenyRule[];
  /** Claude Code plugins every worker runs with, as `name@marketplace`, installed on this machine already. */
  plugins: readonly string[];
  /** The web address of a run's live terminal, with `{workspace}`, `{pane}` and `{key}` filled in per run, or null when this machine serves none. */
  terminal: string | null;
  /** A regular expression the name of a file uploaded to a ticket matches when it is the ticket's plan, or null when the board looks for none. */
  plan: string | null;
  /** How a ticket with no plan is planned before it is worked, or null when this machine plans none. */
  planner: Planner | null;
  /** How a new ticket is written from a person's request on the board, or null when the board offers no New ticket. */
  writer: Writer | null;
  /** The commands that must exit 0 before a run starts, in order: none by default. A failure holds the queue, and the board says why. */
  preflight: readonly Preflight[];
  /** The tracker state a ticket moves to when a worker starts implementing it, if it has not started, or null to leave its state alone. */
  workingState: string | null;
  /**
   * The key of the tracker's ticket that dependency updates belong to (`tickets.dependencyEpic`): every ticket the board files of its own accord goes to its team. Null or absent, the board asks for none (HEY-8). Optional,
   * so a settings object made by hand (a test's) leaves it off.
   */
  dependencyEpic?: string | null;
  /** The repository (`owner/name`) the tool's own defects are filed against (`tickets.toolRepository`). Null or absent, the board asks for no such ticket (HEY-8). */
  toolRepository?: string | null;
  /**
   * The tracker states that mark a ticket as held by another instance in Pick (A11-144): a ticket in one, with no run here, is taken. Absent, the working
   * and planned states the tracker sets; `[]` takes none of them, though a started state is always taken.
   */
  takenStates: readonly string[];
  /**
   * The connector tools a worker may call, as regular expressions matched against the tool's name, each anchored at its start with `^mcp__`.
   * Every other connector stays refused. None by default.
   */
  connectors: readonly string[];
  /** How a person's chosen pull requests are published once they are ready to merge, or null when this machine publishes none. */
  publish: Publisher | null;
  /**
   * Whether a worker opens its pull request as a draft, for a person to mark ready on the board. `false` opens it ready: the run goes straight to
   * review, with no Approve step. True by default.
   */
  drafts: boolean;
  /**
   * Whether this machine gives its workers a design tool (a connector that reads a design), so a design gate's check is done and not declined. False by default:
   * a worker then declines such a check as "unattended worker, no design tool access". A machine fact, like `connectors`, so it stays in the host file.
   */
  designTools: boolean;
  /**
   * Whether the board files a fix ticket for a check that holds a pull request as red on main with no owner, queues it, and brings the held pull requests up to date with main once it merges (A11-428). True by default;
   * false keeps the hold as it was before: the card names only an owner a `Blocked-by:` line or the check's refusal names. Optional, so a settings object made by hand (a test's) leaves it off.
   */
  fixRedMain?: boolean;
  /**
   * Whether the board runs the daily ticket-mode retro, which writes each repository's lessons from its recent runs (A11-432, `retro/retro-job.ts`), and worker and planner briefs carry them (`retro/lessons-brief.ts`). True by default: the offline eval showed no drop with
   * lessons on (A11-432, step 3). Optional, so a settings object made by hand (a test's) leaves it off; the host file's absent key reads as true.
   */
  lessons?: boolean;
  /**
   * Whether a worker runs the reviewer on its local diff before it opens a pull request (A11-440, `local-review.ts`), and `pr:open` refuses a create until that review ran at the
   * worker's current commit. The board's own review of each new head still runs. False by default: the feature turns on only once the offline eval shows a better first-pass verdict
   * at no more tokens than the rounds it saves. Optional, so a settings object made by hand (a test's) leaves it off.
   */
  localReview?: boolean;
  /**
   * Whether the Tickets page shows each ticket's readiness score, which a cheap model makes once per description (A11-443, `readiness.ts`), and offers the writer for a low one. False by default:
   * the feature turns on only once the offline check shows low scores go with more rounds, re-plans or Needs-you. Optional, so a settings object made by hand (a test's) leaves it off.
   */
  readiness?: boolean;
  /**
   * The answerer (A11-438, `auto-answer.ts`): whether a cheap model tries to answer a worker's `needs-human` question from what is written down before the run is parked for a person (`on`, off by default), the confidence
   * an answer needs (`threshold`, 0.9 by default) and the model asked (`model`, `haiku` by default). Optional, so a settings object made by hand (a test's) leaves it off.
   */
  autoAnswer?: AutoAnswerSettings;
  /**
   * Whether this machine can capture the board for a worker (`ticket:capture`): both Chromium builds start, so the worker brief asks for a capture of a page a
   * change alters, and the pull request shows it. False by default: a worker is then not told to capture. Onboard sets it when both builds start.
   */
  capture: boolean;
  /**
   * The skill a worker runs on its whole diff before it pushes or opens a pull request, such as `"a11ign:clean-code-review"`, or null for none. When
   * it is set, the ticket hook refuses a push or a pull request until that skill has run since the worker's last commit (A11-86).
   */
  prReview: string | null;
  /** The name of the reviewer plugin this machine starts for each ready pull request (`"atomic"` is the gate's codex reviewer), or null for none: the block names none, or its plugin is disabled. */
  reviewer: string | null;
  /**
   * Whether this machine's pull requests wait for the reviewer (A11-161): `tickets.providers.reviewer.required`, else true when the block (or the old `tickets.reviewer`) names a reviewer
   * plugin, enabled or not, and false when it names none or there is no block. The work instance, where people review, has no reviewer and is not required; the personal one runs
   * the atomic reviewer and is.
   */
  reviewerRequired: boolean;
  /**
   * When this machine's runs can be published: `tickets.providers.publish.when`, else `"ready-to-merge"`, once a reviewer approved the pull requests. `"awaiting-review"` is for a machine where people review,
   * where the post is how a reviewer finds the pull request: a run out of draft can be published once its pull requests wait on their review and nothing else. Valid under any publisher, `none` included.
   */
  publishWhen: PublishWhen;
  /** Which tickets the Pick view lists. `"assigned"` by default. */
  pick: PickScope;
  /**
   * How many minutes a run whose worker wrote `working` may sit idle with no newer outcome before the board marks it stalled: its background work
   * should have woken it by then. Marking it ends nothing. 30 by default.
   */
  stallMinutes: number;
  /**
   * The job service's client, as the argv prefix the board runs before `job status <id> --json` to read a fleet job a worker waits on (`tickets.fleetCommand`, HEY-187). `["fleet"]` by default. A host whose client is a checkout's script
   * sets it to say how to run that, such as `["pnpm", "--silent", "--dir", "/root/control", "run", "fleet", "--"]`.
   */
  fleetCommand: readonly string[];
  /**
   * How many minutes a queued run may wait on the files another run holds before it holds a reservation on its own files (A11-556): no newer queued run whose files overlap them starts ahead of it. 30 by default.
   */
  overlapReserveMinutes: number;
  /**
   * How many hours a run, or an open pull request, may go with no new event before the board lists it as `stalled` in `needs_attention` (A11-552), by kind. A different thing from `stallMinutes`, which is a `working` worker's idle limit.
   * 3 hours for each kind by default.
   */
  stallTimeoutHours: StallTimeoutHours;
  /**
   * When the board files a ticket of its own for what `needs_attention` lists, and how many tickets agents may file in a day (A11-554): `afterHours`, the hours a detector item must have been listed with no ticket naming its target
   * (6 by default), and `dailyCap`, the tickets the board and the workers file together per UTC day (10 by default).
   */
  filing: FilingSettings;
  /**
   * Whether the board fills idle slots from the ready backlog, and how many runs it queues that way in a UTC day at most (A11-559): on by default, 10 a day. `enabled: false` is the one switch that turns it off.
   */
  idleFill: IdleFillSettings;
  /**
   * The operator run (A11-555): a scheduled, capped one-shot session that works the routine items of `needs_attention`. On by default; `runsPerDay` UTC-day runs at most, `actionsPerRun` actions a run at most, on `model`,
   * and a session may spend `maxBudgetUsd` at most.
   */
  operator: OperatorSettings;
  /** How many decided past runs of one model and effort, of a kind, the queue footer needs before it suggests them (A11-435, `suggest-model.ts`). */
  suggestMinSample: number;
  /** The tokens one worker eval run may spend before it stops at the next ticket (A11-431, `run-eval.ts`). {@link DEFAULT_EVAL_TOKEN_CAP} by default. */
  evalTokenCap: number;
  /**
   * The weighted CI minutes one ticket's pushes may run before the board warns its worker, and, at twice that, holds the run (A11-261); 0 is none. {@link DEFAULT_CI_BUDGET_MINUTES} by default. The figures show whatever it is.
   */
  ciBudgetMinutes: number;
  /**
   * Whether a ticket whose run works only in public repositories is held for its CI spend too (`tickets.ciHoldPublic`, HEY-122). False by default: their minutes are not billed, so it is warned only. Optional, so a settings object made by hand (a test's) leaves it off.
   */
  ciHoldPublic?: boolean;
  /**
   * How many whole hours a BREAKING release (a changeset whose first line starts `Breaking:`) drains for: no new run starts, the live runs finish, and those still live
   * once it has passed are stopped and queued again, and the update applies (A11-90, A11-169). A release that is not breaking waits for nothing. 2 by default.
   */
  updateMaxDeferHours: number;
  /**
   * The conversation comments that say a review was done, by their author's login and the text their body starts with: a repository whose review runs as a CI workflow that comments. The card names one posted or edited
   * after a head (`review comment by <author> at <head>`) where it would say no review is there, and NOTHING reads it as an approval. Empty, the default, names none.
   */
  reviewComments: readonly ReviewCommentMatcher[];
  /** Whether doctor requires the `gh stack` extension of the workers' account, the code host's `stack` setting. True by default. */
  stackRequired: boolean;
  /** The named provider blocks and the old keys still read, as `providers.ts` reports them, for doctor and the Settings page (A11-144). */
  providers: Providers;
}>;

/**
 * Which tickets the Pick view lists: `"assigned"`, the ones assigned to the person whose key the board reads with, or every open ticket of the
 * team whose key is `team` (the prefix of its tickets' keys, such as `A11`), or of the project named `project`. A ticket nobody assigned to the
 * key's person is in a team and often a project, so a machine whose tickets are moved in, or shared out, names one of those.
 */
export type PickScope = "assigned" | Readonly<{ team: string }> | Readonly<{ project: string }>;

/** What a publish run is told, on what, and which connectors it alone may call. */
export type Publisher = Readonly<{
  /** The publish run's instruction, with `{prs}`, the pull requests one per line, and `{dir}`, the folder its files go in, filled in per run. */
  run: string;
  model: string;
  effort: string;
  /** The connector tools a publish run may call beside `connectors`, as regular expressions anchored with `^mcp__`, such as Slack's send. */
  connectors: readonly string[];
}>;

/** What a planning run is told, and where its plan leaves the ticket. */
export type Planner = Readonly<{
  /**
   * The planning worker's instruction, with `{key}` or `{keys}`, and `{dir}`, filled in per run: the tickets it plans, and the folder their plan
   * files go in. One that names `{keys}` plans the tickets queued together in one run: see {@link plansInBatches}.
   */
  run: string;
  /** The tracker state a ticket moves to once its plan is attached, if it has not started, or null to leave its state alone. */
  state: string | null;
}>;

/** What a ticket-writing run is told: the ticket-writing skill, with `{request}` and `{dir}` filled in per run. */
export type Writer = Readonly<{
  /** The writer's instruction, naming {request}, the person's request, and {dir}, the folder its drafts go in. `{mode}` is the board's mode, optional. */
  run: string;
  model: string;
  effort: string;
}>;

/** The `tickets` block of a host file's parsed JSON, or `{}` when it has none. */
export const ticketsBlock = (host: unknown): Record<string, unknown> => (isObject(host) && isObject(host.tickets) ? host.tickets : {});

/** What the answerer is set to (A11-438): see `TicketSettings.autoAnswer`. */
export type AutoAnswerSettings = Readonly<{ on: boolean; threshold: number; model: string }>;

/**
 * The name a claim on a head names its instance by: `tickets.instance`, then the install id, so two installs that share a name are two claimants and a claim
 * by one is never taken as the other's own (A11-149).
 */
export function claimantOf(settings: Pick<TicketSettings, "instance" | "stateDir">): string {
  return `${settings.instance}.${instanceIdOf(settings.stateDir)}`;
}

/**
 * This install's id, eight hex characters kept in its state directory, made the first time it is asked for (A11-149). Two installs that share a host name
 * have different ids, so their claims name different claimants.
 */
export function instanceIdOf(stateDir: string): string {
  const path = join(stateDir, "tickets", "instance-id");
  try {
    const id = readFileSync(path, "utf8").trim();
    if (/^[0-9a-f]{8}$/.test(id)) return id;
  } catch {
    // Not made yet: made below.
  }
  const id = randomBytes(4).toString("hex");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${id}\n`);
  return id;
}

/**
 * The tokens a worker eval run spends before it stops (A11-431): ten tickets at the 90th percentile of a first round on this board's outcome log on 2026-11-16 (29M tokens, cache
 * reads included, of 104 runs), rounded up.
 */
export const DEFAULT_EVAL_TOKEN_CAP = 300_000_000;

/**
 * `tickets.messaging` (in `tickets`, of the parsed host file `host`) is a ticket-only host's messaging (HEY-102). A host with a project holds messaging in its project's `messaging` key and reads no other
 * source, so the key is refused by name there: one that is ignored without a word is a setting the person believes is in force.
 */
export function refuseMessagingOfAHostWithAProject(host: Record<string, unknown>, tickets: Record<string, unknown>): void {
  if (Object.hasOwn(tickets, "messaging") && !hasTicketOnlyShape(host)) {
    throw new TicketSettingsRefusal("tickets.messaging", "is not read on a host that declares a project: messaging is set in its project.json's messaging key");
  }
}

/** The live terminal's web address, read from `field`, or null when none is named. */
export function terminalTemplate(value: unknown, field: string): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string" || !/^https?:\/\/[^\s]+$/.test(value) || !/\{(workspace|pane)\}/.test(value)) {
    throw new TicketSettingsRefusal(field, "must be a web address that names the run's {workspace} or {pane}, such as \"http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal\"");
  }
  return value;
}

/** Refuses `field` unless `pattern` compiles as a regular expression. */
export function refuseUnlessRegularExpression(pattern: string, field: string): void {
  try {
    new RegExp(pattern);
  } catch {
    throw new TicketSettingsRefusal(field, `is not a regular expression: ${JSON.stringify(pattern)}`);
  }
}

/** The states a list names as taken, each a state's name: refused by name when one is not. */
export function takenStatesOf(value: unknown, at: string, fallback: readonly string[]): readonly string[] {
  if (value === undefined) return Object.freeze([...fallback]);
  if (!Array.isArray(value)) throw new TicketSettingsRefusal(at, `must be a list of state names, such as ["In Progress", "Planned"], not ${JSON.stringify(value)}`);
  return Object.freeze(value.map((name: unknown, index) => {
    if (typeof name !== "string" || name.trim() === "") throw new TicketSettingsRefusal(`${at}[${index}]`, `must be a state's name, not ${JSON.stringify(name)}`);
    return name.trim();
  }));
}

/**
 * `tickets.lessons`: true for the board to run the daily retro and write each repository's lessons (A11-432). Absent is true, since the offline eval showed no drop with lessons on (step 3);
 * false turns them off. Any other value is refused by name.
 */
export function lessonsOf(value: unknown): boolean {
  if (value === undefined) return true;
  if (typeof value !== "boolean") throw new TicketSettingsRefusal("tickets.lessons", `must be true or false, not ${JSON.stringify(value)}`);
  return value;
}

/** The hours with no new event after which a target is stalled, by kind of target (A11-552): a run of the queue, or an open pull request. */
export type StallTimeoutHours = Readonly<{ run: number; pull: number }>;

/** How many hours with no new event make a run, or a pull request, stalled when `tickets.stallTimeoutHours` names none (A11-552). */
export const DEFAULT_STALL_TIMEOUT_HOURS = 3;

/** How long a detector item is held before the board files it, and how many tickets agents file in a day (A11-554). */
export type FilingSettings = Readonly<{ afterHours: number; dailyCap: number }>;

/** What `tickets.idleFill` names (A11-559): see {@link TicketSettings.idleFill}. */
export type IdleFillSettings = Readonly<{ enabled: boolean; perDay: number }>;

/** The idle fill's defaults, when `tickets.idleFill` names none of a key (A11-559): on, and 10 runs a UTC day. */
export const DEFAULT_IDLE_FILL: IdleFillSettings = Object.freeze({ enabled: true, perDay: 10 });

/** What `tickets.operator` names (A11-555): see {@link TicketSettings.operator}. */
export type OperatorSettings = Readonly<{ enabled: boolean; runsPerDay: number; actionsPerRun: number; model: string; maxBudgetUsd: number }>;

/** The operator run's defaults, when `tickets.operator` names none of a key (A11-555): on, 24 runs a UTC day, 8 actions a run, Haiku, and $0.50 a session. */
export const DEFAULT_OPERATOR: OperatorSettings = Object.freeze({ enabled: true, runsPerDay: 24, actionsPerRun: 8, model: "haiku", maxBudgetUsd: 0.5 });

/** The minutes a queued run waits on overlap before it holds a reservation, when `tickets.overlapReserveMinutes` names none (A11-556). */
export const DEFAULT_OVERLAP_RESERVE_MINUTES = 30;

/** The hours a detector item is listed with no ticket before the board files one for it, when `tickets.filing.afterHours` names none (A11-554). */
export const DEFAULT_FILING_AFTER_HOURS = 6;

/** The tickets the board and the workers file together per UTC day, when `tickets.filing.dailyCap` names none (A11-554). */
export const DEFAULT_FILING_DAILY_CAP = 10;

/** The whole-number limits on a worker's run, in the order they are checked: its idle time, the runs a suggestion needs (A11-435), an eval run's tokens (A11-431), its CI budget and how long an update may wait for it. */
export function workerLimitsOf(tickets: Readonly<Record<string, unknown>>): Pick<TicketSettings, "stallMinutes" | "overlapReserveMinutes" | "stallTimeoutHours" | "filing" | "idleFill" | "operator" | "suggestMinSample" | "evalTokenCap" | "ciBudgetMinutes" | "ciHoldPublic" | "updateMaxDeferHours"> {
  return {
    stallMinutes: positiveInteger(tickets.stallMinutes, "tickets.stallMinutes", 30),
    overlapReserveMinutes: positiveInteger(tickets.overlapReserveMinutes, "tickets.overlapReserveMinutes", DEFAULT_OVERLAP_RESERVE_MINUTES),
    stallTimeoutHours: stallTimeoutOf(tickets.stallTimeoutHours),
    filing: filingOf(tickets.filing), idleFill: idleFillOf(tickets.idleFill), operator: operatorSettingsOf(tickets.operator),
    suggestMinSample: positiveInteger(tickets.suggestMinSample, "tickets.suggestMinSample", 20),
    evalTokenCap: positiveInteger(tickets.evalTokenCap, "tickets.evalTokenCap", DEFAULT_EVAL_TOKEN_CAP),
    ...ciLimitsOf(tickets),
    updateMaxDeferHours: positiveInteger(tickets.updateMaxDeferHours, "tickets.updateMaxDeferHours", 2),
  };
}

/**
 * `tickets.fleetCommand`: absent (the bare `fleet`), or a non-empty list of non-empty strings, the argv the board runs before `job status <id> --json`. Anything else is refused by name (HEY-187).
 * @param value the setting as the host file holds it
 */
export function fleetCommandOf(value: unknown): readonly string[] {
  if (value === undefined) return DEFAULT_FLEET_COMMAND;
  if (!Array.isArray(value) || value.length === 0 || value.some((part) => typeof part !== "string" || part.trim() === "")) {
    throw new TicketSettingsRefusal("tickets.fleetCommand", `must be a non-empty list of non-empty strings, the job service's client as a command, such as ["fleet"], not ${JSON.stringify(value)}`);
  }
  return Object.freeze([...value] as string[]);
}

/**
 * `tickets.stallTimeoutHours`: absent, or an object with an optional `run` and an optional `pull`, each a number of hours above 0 (a fraction is allowed). Any other key, a value that is not an object, and a value that is not a
 * positive number are each refused by name (A11-552).
 * @param value the setting as the host file holds it
 */
function stallTimeoutOf(value: unknown): StallTimeoutHours {
  const field = "tickets.stallTimeoutHours";
  if (value === undefined) return Object.freeze({ run: DEFAULT_STALL_TIMEOUT_HOURS, pull: DEFAULT_STALL_TIMEOUT_HOURS });
  if (!isObject(value) || Object.keys(value).some((key) => key !== "run" && key !== "pull")) throw new TicketSettingsRefusal(field, `must be { "run": <hours>, "pull": <hours> }, each optional, not ${JSON.stringify(value)}`);
  return Object.freeze({ run: positiveHours(value.run, `${field}.run`), pull: positiveHours(value.pull, `${field}.pull`) });
}

/**
 * A number of hours above 0 read from the host file, or {@link DEFAULT_STALL_TIMEOUT_HOURS} when it is absent.
 * @param value the setting as the host file holds it
 * @param field the setting's name, for the refusal
 */
function positiveHours(value: unknown, field: string): number {
  if (value === undefined) return DEFAULT_STALL_TIMEOUT_HOURS;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw new TicketSettingsRefusal(field, `must be a number of hours above 0, not ${JSON.stringify(value)}`);
  return value;
}

/**
 * `tickets.filing`: absent, or an object with an optional `afterHours`, a number of hours above 0 (a fraction is allowed), and an optional `dailyCap`, a whole number of 0 or more (0 files nothing). Any other key, a value that is
 * not an object, and a value of the wrong kind are each refused by name (A11-554).
 * @param value the setting as the host file holds it
 */
function filingOf(value: unknown): FilingSettings {
  const field = "tickets.filing";
  if (value === undefined) return Object.freeze({ afterHours: DEFAULT_FILING_AFTER_HOURS, dailyCap: DEFAULT_FILING_DAILY_CAP });
  if (!isObject(value) || Object.keys(value).some((key) => key !== "afterHours" && key !== "dailyCap")) throw new TicketSettingsRefusal(field, `must be { "afterHours": <hours>, "dailyCap": <tickets> }, each optional, not ${JSON.stringify(value)}`);
  return Object.freeze({ afterHours: filingHours(value.afterHours), dailyCap: nonNegativeInteger(value.dailyCap, `${field}.dailyCap`, DEFAULT_FILING_DAILY_CAP) });
}

/**
 * `tickets.filing.afterHours`: a number of hours above 0, or {@link DEFAULT_FILING_AFTER_HOURS} when it is absent.
 * @param value the setting as the host file holds it
 */
function filingHours(value: unknown): number {
  if (value === undefined) return DEFAULT_FILING_AFTER_HOURS;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw new TicketSettingsRefusal("tickets.filing.afterHours", `must be a number of hours above 0, not ${JSON.stringify(value)}`);
  return value;
}

/**
 * `tickets.idleFill`: absent, or an object with an optional `enabled` (a boolean) and an optional `perDay` (a whole number of 1 or more). Any other key, a value that is not an object, and a value of the wrong kind are each refused
 * by name (A11-559).
 * @param value the setting as the host file holds it
 */
function idleFillOf(value: unknown): IdleFillSettings {
  const field = "tickets.idleFill";
  if (value === undefined) return DEFAULT_IDLE_FILL;
  if (!isObject(value) || Object.keys(value).some((key) => key !== "enabled" && key !== "perDay")) throw new TicketSettingsRefusal(field, `must be { "enabled": <true|false>, "perDay": <runs> }, each optional, not ${JSON.stringify(value)}`);
  if (value.enabled !== undefined && typeof value.enabled !== "boolean") throw new TicketSettingsRefusal(`${field}.enabled`, `must be true or false, not ${JSON.stringify(value.enabled)}`);
  return Object.freeze({ enabled: value.enabled ?? DEFAULT_IDLE_FILL.enabled, perDay: positiveInteger(value.perDay, `${field}.perDay`, DEFAULT_IDLE_FILL.perDay) });
}

/**
 * `tickets.operator`: absent, or an object with optional `enabled` (a boolean), `runsPerDay` (a whole number of 0 or more; 0 runs none), `actionsPerRun` (a whole number above 0), `model` (one word) and `maxBudgetUsd` (a number above 0). An
 * other key, a value that is not an object, and a value of the wrong kind are each refused by name (A11-555).
 * @param value the setting as the host file holds it
 */
function operatorSettingsOf(value: unknown): OperatorSettings {
  if (value === undefined) return DEFAULT_OPERATOR;
  const given = operatorBlock(value);
  return Object.freeze({
    enabled: operatorEnabled(given.enabled),
    runsPerDay: nonNegativeInteger(given.runsPerDay, "tickets.operator.runsPerDay", DEFAULT_OPERATOR.runsPerDay),
    actionsPerRun: positiveInteger(given.actionsPerRun, "tickets.operator.actionsPerRun", DEFAULT_OPERATOR.actionsPerRun),
    model: operatorModel(given.model),
    maxBudgetUsd: operatorBudget(given.maxBudgetUsd),
  });
}

export function positiveInteger(value: unknown, field: string, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || (value as number) < 1) throw new TicketSettingsRefusal(field, `must be a whole number of 1 or more, not ${JSON.stringify(value)}`);
  return value as number;
}

/** `value` as the object `tickets.operator` is, with only the operator's own keys; REFUSES naming `tickets.operator` for anything else. */
function operatorBlock(value: unknown): Readonly<Record<string, unknown>> {
  if (isObject(value) && Object.keys(value).every((key) => Object.hasOwn(DEFAULT_OPERATOR, key))) return value;
  throw new TicketSettingsRefusal("tickets.operator", `must be { "enabled": <true|false>, "runsPerDay": <runs>, "actionsPerRun": <actions>, "model": "<model>", "maxBudgetUsd": <dollars> }, each optional, not ${JSON.stringify(value)}`);
}

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** `tickets.operator.enabled`: the `value` as a boolean, or on when it is absent. */
function operatorEnabled(value: unknown): boolean {
  if (value === undefined) return DEFAULT_OPERATOR.enabled;
  if (typeof value !== "boolean") throw new TicketSettingsRefusal("tickets.operator.enabled", `must be true or false, not ${JSON.stringify(value)}`);
  return value;
}

/** `tickets.operator.model`: the `value` as one word `claude --model` takes (a letter or digit first, then letters, digits, `.`, `_` or `-`), or {@link DEFAULT_OPERATOR}'s when it is absent. */
function operatorModel(value: unknown): string {
  if (value === undefined) return DEFAULT_OPERATOR.model;
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)) throw new TicketSettingsRefusal("tickets.operator.model", `must be one word, such as "haiku" or "sonnet", not ${JSON.stringify(value)}`);
  return value;
}

/** `tickets.operator.maxBudgetUsd`: the `value` as a number of dollars above 0, or {@link DEFAULT_OPERATOR}'s when it is absent. */
function operatorBudget(value: unknown): number {
  if (value === undefined) return DEFAULT_OPERATOR.maxBudgetUsd;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw new TicketSettingsRefusal("tickets.operator.maxBudgetUsd", `must be a number of dollars above 0, not ${JSON.stringify(value)}`);
  return value;
}

/** The two CI keys of the `tickets` block: `ciBudgetMinutes` and `ciHoldPublic`, refused by name. The board's start reads them with this, and so does each CI sweep (`ci-spend/live-settings.ts`). */
export function ciLimitsOf(tickets: Readonly<Record<string, unknown>>): Readonly<{ ciBudgetMinutes: number; ciHoldPublic: boolean }> {
  const ciHoldPublic = tickets.ciHoldPublic === undefined ? false : tickets.ciHoldPublic;
  if (typeof ciHoldPublic !== "boolean") throw new TicketSettingsRefusal("tickets.ciHoldPublic", `must be true or false, not ${JSON.stringify(ciHoldPublic)}`);
  return { ciBudgetMinutes: nonNegativeInteger(tickets.ciBudgetMinutes, "tickets.ciBudgetMinutes", DEFAULT_CI_BUDGET_MINUTES), ciHoldPublic };
}

/** A whole number of 0 or more read from the host file as `value`, named `field` when refused, or `fallback` when the key is absent: for a setting where 0 is "off". */
function nonNegativeInteger(value: unknown, field: string, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || (value as number) < 0) throw new TicketSettingsRefusal(field, `must be a whole number of 0 or more, not ${JSON.stringify(value)}`);
  return value as number;
}
