import type { PageValue } from "./PageContext.types.ts";
import type { SkillJob } from "./claude-model.ts";
import type { ClaudePlugin, HealthLine, Need } from "./claude-model.types.ts";
import type { Status } from "./plugins-model.types.ts";
/** Removes a Claude plugin from the workers' list. */
export type RemoveClaudePlugin = () => void;

/** The props of the form that adds a Claude plugin: what was typed, its setter, whether it can be added, and the add. */
export type AddPluginFormProps = Readonly<{ entry: string; setEntry: (entry: string) => void; ready: boolean; add: () => void }>;

/** The props of the card's head: the plugin, and its status. */
export type ClaudeHeadProps = Readonly<{ plugin: ClaudePlugin; status: Status }>;

/** The props of a Claude plugin's card: the plugin. */
export type ClaudeCardProps = Readonly<{ plugin: ClaudePlugin }>;

/** The props of a card's body: the plugin, whether controls are drawn, whether a change is busy, and the removal. */
export type ClaudeBodyProps = Readonly<{ plugin: ClaudePlugin; controls: boolean; busy: boolean; remove: RemoveClaudePlugin }>;

/** The props of the card's actions: whether a change is busy, and the removal. */
export type ClaudeActionsProps = Readonly<{ busy: boolean; remove: RemoveClaudePlugin }>;

/** The props of a plugin's health: the plugin to check. */
export type HealthProps = Readonly<{ plugin: ClaudePlugin }>;

/** The props of one line of health. */
export type HealthCheckProps = Readonly<{ line: HealthLine }>;

/** The props of the skills of a plugin: the plugin whose skills are chosen. */
export type SkillsProps = Readonly<{ plugin: ClaudePlugin }>;

/** The props of the rows of skill choices: the jobs, and the plugin they are chosen for. */
export type SkillRowsProps = Readonly<{ jobs: readonly SkillJob[]; plugin: ClaudePlugin }>;

/** The props of the plan file's row: the plugin whose plan file is named. */
export type PlanFileRowProps = Readonly<{ plugin: ClaudePlugin }>;

/** The props of the skill choice of one job. */
export type SkillSelectProps = Readonly<{ job: SkillJob; plugin: ClaudePlugin }>;

/** The props of the control that names a job's skill: the job, its plugin, its text, the skill chosen, and the id of the control. */
export type SkillControlProps = Readonly<{ job: SkillJob; plugin: ClaudePlugin; text: string | null; chosen: string | null; id: string }>;

/** The props of the picker of a job's skill, which is the control's. */
export type SkillPickerProps = SkillControlProps;

/** The props of the needs of a plugin: the plugin whose needs are listed. */
export type NeedsProps = Readonly<{ plugin: ClaudePlugin }>;

/** The props of one need: what this machine has of it. */
export type NeedRowProps = Readonly<{ need: Need }>;

/** The arguments of the add draft: the answer, the changes, and the typed entry. */
export type AddDraftArguments = Readonly<{ answer: PageValue["answer"]; changes: PageValue["changes"]; text: string }>;
