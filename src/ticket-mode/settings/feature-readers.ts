/** The `tickets` keys that each hold one switch, one name or the pick scope, each read with its default and refused by name when it has the wrong kind. */
import type { ProjectPick, TeamPick } from "./feature-readers.types.ts";
import type { AutoAnswerSettings, ImprovementSettings, PickScope } from "./index.types.ts";
import { DEFAULT_AUTO_ANSWER_THRESHOLD, DEFAULT_IMPROVEMENTS_PER_WEEK, IS_AUTO_ANSWER_ON_BY_DEFAULT, IS_AUTO_ANSWER_REVIEWS_ON_BY_DEFAULT, IS_EVAL_LIVE_ON_BY_DEFAULT, IS_READINESS_ON_BY_DEFAULT } from "./setting-defaults.ts";
import { TicketSettingsRefusalError } from "./settings-refusal.ts";
import { isObject, positiveInteger } from "./value-readers.ts";

const PR_REVIEW_SHAPE = "must be a skill's name, `name` or `plugin:name`, such as \"a11ign:clean-code-review\"";

const PICK_SHAPE = "must be \"assigned\", { \"team\": \"<team key, such as A11>\" } or { \"project\": \"<project name>\" }";
/** A team's key as Linear spells one: a letter, then letters and digits. */
const TEAM_KEY = /^[A-Za-z][A-Za-z0-9]*$/;

/**
 * `tickets.designTools`: true when workers have a design tool, so a design gate's check is done. Absent is false. Any other value is refused by name.
 * @param value the setting as the host file holds it
 */
export function hasDesignTools(value: unknown): boolean {
  if (value === undefined) return false;
  if (typeof value !== "boolean") throw new TicketSettingsRefusalError("tickets.designTools", `must be true or false, not ${JSON.stringify(value)}`);
  return value;
}

/**
 * `tickets.autoAnswer`, `tickets.autoAnswerReviews`, `tickets.autoAnswerThreshold` and `tickets.autoAnswerModel`: off, off, 0.9 and `haiku` when absent. A switch that is not true or false, a threshold that is not a number above 0 and at most 1, and a
 * model that is not a word are each refused by name.
 * @param tickets the `tickets` block of the host file
 */
export function autoAnswerOf(tickets: Readonly<Record<string, unknown>>): AutoAnswerSettings {
  const { autoAnswer: on = IS_AUTO_ANSWER_ON_BY_DEFAULT, autoAnswerReviews: reviews = IS_AUTO_ANSWER_REVIEWS_ON_BY_DEFAULT, autoAnswerThreshold: threshold = DEFAULT_AUTO_ANSWER_THRESHOLD, autoAnswerModel: model = "haiku" } = tickets;
  if (typeof on !== "boolean") throw new TicketSettingsRefusalError("tickets.autoAnswer", `must be true or false, not ${JSON.stringify(on)}`);
  if (typeof reviews !== "boolean") throw new TicketSettingsRefusalError("tickets.autoAnswerReviews", `must be true or false, not ${JSON.stringify(reviews)}`);
  const isThresholdRefused = typeof threshold !== "number" || !(threshold > 0 && threshold <= 1);
  if (isThresholdRefused) throw new TicketSettingsRefusalError("tickets.autoAnswerThreshold", `must be a number above 0 and at most 1, not ${JSON.stringify(threshold)}`);
  if (typeof model !== "string" || !/^[\w.[\]-]+$/.test(model)) throw new TicketSettingsRefusalError("tickets.autoAnswerModel", `must be a model name, such as "haiku", not ${JSON.stringify(model)}`);
  return { on, reviews, threshold, model };
}

/**
 * `tickets.fixRedMain`: false for the board not to file fix tickets for checks red on main. Absent is true. Any other value is refused by name.
 * @param value the setting as the host file holds it
 */
export function isFixRedMainOn(value: unknown): boolean {
  if (value === undefined) return true;
  if (typeof value !== "boolean") throw new TicketSettingsRefusalError("tickets.fixRedMain", `must be true or false, not ${JSON.stringify(value)}`);
  return value;
}

/**
 * `tickets.lessons`: true for the board to run the daily retro and write each repository's lessons. Absent is true, since the offline eval showed no drop with lessons on;
 * false turns them off. Any other value is refused by name.
 * @param value the setting as the host file holds it
 */
export function isLessonsOn(value: unknown): boolean {
  if (value === undefined) return true;
  if (typeof value !== "boolean") throw new TicketSettingsRefusalError("tickets.lessons", `must be true or false, not ${JSON.stringify(value)}`);
  return value;
}

/**
 * `tickets.readiness`: true for the Tickets page to show each ticket's readiness score. Absent is {@link IS_READINESS_ON_BY_DEFAULT}. Any other value is refused by name.
 * @param value the setting as the host file holds it
 */
export function isReadinessOn(value: unknown): boolean {
  if (value === undefined) return IS_READINESS_ON_BY_DEFAULT;
  if (typeof value !== "boolean") throw new TicketSettingsRefusalError("tickets.readiness", `must be true or false, not ${JSON.stringify(value)}`);
  return value;
}

/**
 * `tickets.localReview`: true for a worker to run the reviewer on its local diff before it opens a pull request. Absent is false. Any other value is refused by name.
 * @param value the setting as the host file holds it
 */
export function isLocalReviewOn(value: unknown): boolean {
  if (value === undefined) return false;
  if (typeof value !== "boolean") throw new TicketSettingsRefusalError("tickets.localReview", `must be true or false, not ${JSON.stringify(value)}`);
  return value;
}

/**
 * `tickets.evalLive`: true for `atomaut eval run --live` to call a model. Absent is false, and turning it off stops a run before its next trial. Any other value is refused by name.
 * @param value the setting as the host file holds it
 */
export function isEvalLiveOn(value: unknown): boolean {
  if (value === undefined) return IS_EVAL_LIVE_ON_BY_DEFAULT;
  if (typeof value !== "boolean") throw new TicketSettingsRefusalError("tickets.evalLive", `must be true or false, not ${JSON.stringify(value)}`);
  return value;
}

/**
 * `tickets.capture`: true when this machine can capture the board for a worker. Absent is false. Any other value is refused by name.
 * @param value the setting as the host file holds it
 */
export function isCaptureOn(value: unknown): boolean {
  if (value === undefined) return false;
  if (typeof value !== "boolean") throw new TicketSettingsRefusalError("tickets.capture", `must be true or false, not ${JSON.stringify(value)}`);
  return value;
}

/**
 * `tickets.drafts`: true, or false for a worker to open its pull request ready. Absent is true. Any other value is refused by name.
 * @param value the setting as the host file holds it
 */
export function isDraftsOn(value: unknown): boolean {
  if (value === undefined) return true;
  if (typeof value !== "boolean") throw new TicketSettingsRefusalError("tickets.drafts", `must be true or false, not ${JSON.stringify(value)}`);
  return value;
}

/**
 * `tickets.prReview`: the pre-PR review skill's name, or absent for none. Any other value is refused by name. This is the `prReview` extension point's host
 * key: whether a plugin provides the name is checked by `contractRows`, not here.
 * @param value the setting as the host file holds it
 */
export function prReviewOf(value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string" || !/^[\w.-]+(:[\w.-]+)?$/.test(value)) throw new TicketSettingsRefusalError("tickets.prReview", `${PR_REVIEW_SHAPE}, not ${JSON.stringify(value)}`);
  return value;
}

/**
 * `tickets.pick`: absent or `"assigned"` is the key's own tickets; one object naming exactly one team key or one project name lists every open
 * ticket of it. A team key is upper-cased, as Linear stores it; a project name has its outer spaces dropped. Anything else is refused by name.
 * @param value the setting as the host file holds it
 */
export function pickOf(value: unknown): PickScope {
  if (value === undefined || value === "assigned") return "assigned";
  const isTeamPick = (candidate: unknown): candidate is TeamPick => isObject(candidate) && Object.keys(candidate).length === 1
    && typeof candidate.team === "string" && TEAM_KEY.test(candidate.team);
  const isProjectPick = (candidate: unknown): candidate is ProjectPick => isObject(candidate) && Object.keys(candidate).length === 1
    && typeof candidate.project === "string" && candidate.project.trim() !== "";
  if (isTeamPick(value)) return Object.freeze({ team: value.team.toUpperCase() });
  if (isProjectPick(value)) return Object.freeze({ project: value.project.trim() });
  throw new TicketSettingsRefusalError("tickets.pick", `${PICK_SHAPE}, not ${JSON.stringify(value)}`);
}

const IMPROVEMENTS = "tickets.improvements";
const IMPROVEMENT_KEYS: readonly string[] = ["enabled", "draftPulls", "perWeek", "maxUsd"];

/**
 * The setting as the host file holds it, or nothing when it is absent. Any other key or value is refused by name.
 * @param value `tickets.improvements`
 */
export function improvementsOf(value: unknown): ImprovementSettings | undefined {
  if (value === undefined) return undefined;
  const given = improvementBlockOf(value);
  const settings = improvementKeysOf(given);
  if (settings.enabled && settings.maxUsd === null) throw new TicketSettingsRefusalError(`${IMPROVEMENTS}.maxUsd`, "is needed while enabled is true: the most one attempt may spend, in dollars");
  if (settings.draftPulls && !settings.enabled) throw new TicketSettingsRefusalError(`${IMPROVEMENTS}.draftPulls`, "is true only while enabled is true");
  return Object.freeze(settings);
}

/** Each key of the block `given`, read with its default. */
function improvementKeysOf(given: Readonly<Record<string, unknown>>): ImprovementSettings {
  return {
    enabled: improvementSwitchOf(given.enabled, "enabled"),
    draftPulls: improvementSwitchOf(given.draftPulls, "draftPulls"),
    perWeek: positiveInteger(given.perWeek, `${IMPROVEMENTS}.perWeek`, DEFAULT_IMPROVEMENTS_PER_WEEK),
    maxUsd: improvementDollarsOf(given.maxUsd),
  };
}

function improvementBlockOf(value: unknown): Readonly<Record<string, unknown>> {
  if (!isObject(value)) throw new TicketSettingsRefusalError(IMPROVEMENTS, `must be an object of ${IMPROVEMENT_KEYS.join(", ")}, not ${JSON.stringify(value)}`);
  const unknown = Object.keys(value).find((key) => !IMPROVEMENT_KEYS.includes(key) && !key.startsWith("_"));
  if (unknown !== undefined) throw new TicketSettingsRefusalError(`${IMPROVEMENTS}.${unknown}`, `is not a key of it: they are ${IMPROVEMENT_KEYS.join(", ")}`);
  return value;
}

function improvementSwitchOf(value: unknown, key: string): boolean {
  if (value === undefined) return false;
  if (typeof value !== "boolean") throw new TicketSettingsRefusalError(`${IMPROVEMENTS}.${key}`, `must be true or false, not ${JSON.stringify(value)}`);
  return value;
}

function improvementDollarsOf(value: unknown): number | null {
  if (value === undefined) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw new TicketSettingsRefusalError(`${IMPROVEMENTS}.maxUsd`, `must be a number of dollars above 0, not ${JSON.stringify(value)}`);
  return value;
}
