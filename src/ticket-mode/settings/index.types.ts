/** The types of the ticket settings a host file reads into: the settings object the board, the doctor and the workers take, and the named blocks it holds. */
import type { ReviewCommentMatcher } from "../../plugins/contracts/review-comments.types.ts";
import type { PublishWhen } from "../board-view/publish-when.ts";
import type { EventSourceSetting } from "../change-hints/event-source.types.ts";
import type { Preflight } from "../pool/preflight.types.ts";
import type { Providers } from "../providers/providers.types.ts";
import type { MonitoringSettings } from "./monitoring-settings.types.ts";

/**
 * A command this machine's workers may not run: a regular expression matched against the whole Bash command, and the reason the worker is told. A rule with `readsCalls`, which only the built-in
 * rules set, is matched instead against each call the command runs (`commandsRun`), so a command that only mentions one passes (HEY-299). Where the reader cannot follow all the command runs, the pattern is matched against the whole command too (HEY-304).
 */
export type DenyRule = Readonly<{ pattern: string; reason: string; readsCalls?: true }>;

/** What `atomaut improve` may do by itself, and spend (HEY-642). `maxUsd` is null only while `enabled` is false. */
export type ImprovementSettings = Readonly<{ enabled: boolean; draftPulls: boolean; perWeek: number; maxUsd: number | null }>;

/** What one competition between two builds of a ticket may use (HEY-641). `maxUsd` is null only while `enabled` is false. */
export type CompetitiveSettings = Readonly<{
  enabled: boolean;
  builders: 2;
  reviewers: number;
  maxReviewRounds: number;
  maxUsd: number | null;
  maxMinutes: number;
  /** One model for each builder, or null for the ticket's own. */
  models: readonly [string, string] | null;
}>;

/**
 * Machine facts only: no repository can know which repositories this machine has checked out, where worktrees go, how many workers it can carry or where the tracker's key lives. Nothing here is a fact about one repository: a worker reads its own `CLAUDE.md`, and chooses the repository only when none is planned or defaulted from its ticket's project.
 */
export type TicketSettings = Readonly<{
  /**
   * Repository name -> its local checkout, as many as the machine has. The one part of the settings that changes after they are read: the board adds a repository it cloned on demand (A11-355), and no other
   * code writes it. It is not frozen, so every reader of the settings sees a clone the board adds without a restart.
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
   * The key of the tracker's ticket that dependency updates belong to (`tickets.dependencyEpic`): every ticket the board files of its own accord goes to its team. Absent, the board asks for none (HEY-8). Optional,
   * so a settings object made by hand (a test's) leaves it off.
   */
  dependencyEpic?: string;
  /** The repository (`owner/name`) the tool's own defects are filed against (`tickets.toolRepository`). Absent, the board asks for no such ticket (HEY-8). */
  toolRepository?: string;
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
  /** The paths that never hold a run (`tickets.neverHold`, HEY-319), each `<path>` or `<repo>:<path>`, where a path is one file or `<folder>/**`. None by default. Optional: absent is the 15 of the default, as the board's start sets it. */
  neverHold?: readonly string[];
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
   * false keeps the hold as it was before: the card names only an owner a `Blocked-by:` line or the check's refusal names. Optional: absent is the 15 of the default, as the board's start sets it.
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
   * at no more tokens than the rounds it saves. Optional: absent is the 15 of the default, as the board's start sets it.
   */
  localReview?: boolean;
  /**
   * Whether the Tickets page shows each ticket's readiness score, which a cheap model makes once per description (A11-443, `readiness.ts`), and offers the writer for a low one. False by default:
   * the feature turns on only once the offline check shows low scores go with more rounds, re-plans or Needs-you. Optional: absent is the 15 of the default, as the board's start sets it.
   */
  readiness?: boolean;
  /**
   * The answerer (A11-438, `auto-answer.ts`): whether a cheap model tries to answer a worker's `needs-human` question from what is written down before the run is parked for a person (`on`, off by default), the confidence
   * an answer needs (`threshold`, 0.9 by default) and the model asked (`model`, `haiku` by default). Optional: absent is the 15 of the default, as the board's start sets it.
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
  /** What `tickets.eventSources` names (HEY-287): the source of change hints of each repository it lists; the rest are `auto`. */
  eventSources: Readonly<Record<string, EventSourceSetting>>;
  /** Where the optional monitoring stack is (HEY-289), or null when the host file names none. */
  monitoring: MonitoringSettings | null;
  /** How many decided past runs of one model and effort, of a kind, the queue footer needs before it suggests them (A11-435, `suggest-model.ts`). */
  suggestMinSample: number;
  /** The tokens one worker eval run may spend before it stops at the next ticket (A11-431, `run-eval.ts`). {@link DEFAULT_EVAL_TOKEN_CAP} by default. */
  evalTokenCap: number;
  /** Whether `atomaut eval run --live` may call a model (`tickets.evalLive`, HEY-637). False by default. Optional, so a settings object made by hand leaves it off. */
  evalLive?: boolean;
  /** `tickets.competitive` (HEY-641). Absent is off. */
  competitive?: CompetitiveSettings;
  /** `tickets.triage` (HEY-675). Absent is off. */
  triage?: TriageSettings;
  /** `tickets.improvements` (HEY-642). Absent is off. */
  improvements?: ImprovementSettings;
  /**
   * The weighted CI minutes one ticket's pushes may run before the board warns its worker, and, at twice that, holds the run (A11-261); 0 is none. {@link DEFAULT_CI_BUDGET_MINUTES} by default. The figures show whatever it is.
   */
  ciBudgetMinutes: number;
  /**
   * Whether a ticket whose run works only in public repositories is held for its CI spend too (`tickets.ciHoldPublic`, HEY-122). False by default: their minutes are not billed, so it is warned only. Optional: absent is the 15 of the default, as the board's start sets it.
   */
  ciHoldPublic?: boolean;
  /** Whether the board clones every repository of the organisation by itself, and one a plan or a worker names (`tickets.cloneOrganisation`). False by default: only repositories a person picked are cloned. */
  cloneOrganisation?: boolean;
  /**
   * The minutes an organisation's CI jobs may wait before no new ticket of its repositories starts (`tickets.githubLineMinutes`, HEY-690); 0 is no hold, 15 by default. Optional: absent is the 15 of the default, as the board's start sets it.
   */
  githubLineMinutes?: number;
  /** The most open pull requests a repository has before no new ticket of it starts, by lower-cased `owner/name` (`tickets.openPullLimits`, HEY-690). Absent is no limit. */
  openPullLimits?: Readonly<Record<string, number>>;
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
  /** The named provider blocks and the old keys still read, as `providers.ts` reports them, for doctor and the Settings page. The old keys stand for one release, as aliases, and `doctor --fix` moves them. */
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
   * files go in. One that names `{keys}` plans the tickets queued together in one run: see {@link hasPlansInBatches}.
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

/** What the answerer is set to (A11-438): see `TicketSettings.autoAnswer`. */
export type AutoAnswerSettings = Readonly<{ on: boolean; reviews: boolean; threshold: number; model: string }>;

/** The hours with no new event after which a target is stalled, by kind of target (A11-552): a run of the queue, or an open pull request. */
export type StallTimeoutHours = Readonly<{ run: number; pull: number }>;

/** How long a detector item is held before the board files it, and how many tickets agents file in a day (A11-554). */
export type FilingSettings = Readonly<{ afterHours: number; dailyCap: number; gather?: readonly GatherRule[]; staleDays?: number }>;

/** One rule of `tickets.filing.gather` (HEY-609): the heading its findings are listed under, the repository they are about (an `owner/name` or a clone key), and the pattern their title or their description must match. At least one pattern is set. */
export type GatherRule = Readonly<{ name: string; repository: string; title?: string; description?: string }>;

/** What `tickets.idleFill` names (A11-559): see {@link TicketSettings.idleFill}. */
export type IdleFillSettings = Readonly<{ enabled: boolean; perDay: number }>;

/** What `tickets.triage` names (HEY-675): `goal` is what the held findings are judged by, and the rest say when a run starts, what it may spend and what the board may do with it a day. */
export type TriageSettings = Readonly<{ enabled: boolean; act: boolean; goal: string; afterHours: number; heldNotes: number; whenIdle: boolean; minHoursBetween: number; maxUsd: number; filePerDay: number; queuePerDay: number }>;

/** The keys of `tickets.triage` that hold a number. */
export type NumberKey = "afterHours" | "heldNotes" | "minHoursBetween" | "maxUsd" | "filePerDay" | "queuePerDay";

/** What a number of `tickets.triage` must be, and the words that refuse one that is not. */
export type NumberRule = Readonly<{ holds: (value: number) => boolean; wants: string }>;

/** What `tickets.operator` names (A11-555): see {@link TicketSettings.operator}. */
export type OperatorSettings = Readonly<{ enabled: boolean; runsPerDay: number; actionsPerRun: number; model: string; maxBudgetUsd: number }>;
