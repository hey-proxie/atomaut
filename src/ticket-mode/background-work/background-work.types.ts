// @ts-check
/** The types of the background-work reader: the work a transcript or a pane shows, and what it reads from each record. */

/** The background work a transcript shows as started and not yet ended: the ids of its shells, monitors, agents and Workflow runs, in the order they started. */
export type LiveBackgroundWork = Readonly<{ shells: readonly string[]; monitors: readonly string[]; agents: readonly string[]; workflows: readonly string[] }>;

/**
 * The background work a pane's status line counts: `· 1 shell, 1 monitor`, or `· 2 background tasks` once an agent runs beside a shell, which does not say
 * the kinds (`tasks`). Zero for each kind the line does not show.
 */
export type PaneBackgroundWork = Readonly<{ shells: number; monitors: number; tasks: number }>;

/** The kind of background work a launching call starts. */
export type Kind = "shell" | "monitor" | "agent" | "workflow";

/** What a call was answered with: the result's text, and the fields Claude Code records beside it (`toolUseResult`). */
export type Answer = Readonly<{ text: string; fields: unknown }>;

/** A tool whose call can leave background work running: the kind of work, and where its answer names the work's id. `revives`: the id may be one that ended. */
export type Launcher = Readonly<{ kind: Kind; idIn: (answer: Answer) => string | undefined; revives?: true }>;

/** What the lines read so far say: the calls awaiting a result, the work started and when its launch was recorded (when the record says), the ids ended, and the notices already counted. */
export type Tally = Readonly<{ pending: Map<string, Launcher>; started: Map<string, Kind>; launchedAt: Map<string, number>; ended: Set<string>; notices: Set<string> }>;

/** The launcher of a started work, and the time its launch was recorded at, when the record says. */
export type Launch = Readonly<{ launcher: Launcher; at: number | undefined }>;

/** A `<task-notification>` a record carries: the id of the work it is about, and its text. */
export type Notice = Readonly<{ id: string; body: string }>;

/** A message record's `content`, when it has one. */
export type BlockContent = Readonly<{ content?: unknown }>;

/** A tool call's `input`, when it names `run_in_background`. */
export type ToolInput = Readonly<{ run_in_background?: unknown }>;

/** A content block that may carry `text`. */
export type TextBlock = Readonly<{ text?: unknown }>;
