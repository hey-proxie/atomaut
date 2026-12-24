// @ts-check
/**
 * The four claim-lifecycle labels are imported from `claim-labels.ts`, not parsed here: that file is an import-free leaf, so nothing depending on it can form a cycle.
 */
import { readFileSync } from "node:fs";
import { CLAIM_LABEL, READY_LABEL, STARTED_LABEL, WAS_READY_LABEL } from "../claims/claim-labels.ts";
import { HOME_SETTINGS, ProjectDeclarationRefusal, TICKET_ONLY_CHECKOUT } from "./project-config.ts";

export { CLAIM_LABEL, READY_LABEL, STARTED_LABEL, WAS_READY_LABEL };

const SOURCE = ".agent-org/project.json";

export type ResourcePattern = { pattern: RegExp, reason: string, named: boolean };
export type Labels = { backlog: string, needsChairman: string, outOfRelease: string, blocked: string };
export type Prefixes = { lane: string, session: string, answer: string };
export type Milestones = { roadToVersionOne: string, outOfRelease: string };
export type TemplateFields = { acceptance: string, closes: string, fleet: string };
export type Vocabulary = { labels: Labels, prefixes: Prefixes, milestones: Milestones, lanesFile: string, templateFields: TemplateFields, fleetQuestion: string, resources: ResourcePattern[] };

/**
 * @param value the value to test
 * @returns whether the value is a plain object
 */
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const describe = (value: unknown) => (value === null ? "null" : Array.isArray(value) ? "an array" : `a ${typeof value}`);

let cached: Readonly<Vocabulary> | undefined;

/**
 * The a11ign vocabulary, read once from `.agent-org/project.json` at `HOME_SETTINGS`, the way `project-config.ts` reads `tracker` and `code`.
 * a11ign's values are read back rather than assumed, so a second project can name its own.
 * @returns the vocabulary the declaration names
 */
export function homeVocabulary(): Readonly<Vocabulary> {
  if (HOME_SETTINGS === TICKET_ONLY_CHECKOUT) return ticketOnlyVocabulary();
  if (cached === undefined) cached = parseVocabulary(parsedDeclarationOf(`${HOME_SETTINGS}/${SOURCE}`));
  return cached;
}

function parsedDeclarationOf(path: string): unknown {
  const text = declarationTextOf(path);
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new ProjectDeclarationRefusal({ field: "(file)", reason: "it is not valid JSON", source: path, options: { cause } });
  }
}

function declarationTextOf(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (cause) {
    throw new ProjectDeclarationRefusal({ field: "(file)", reason: "the declaration cannot be read", source: path, options: { cause } });
  }
}

/**
 * Parse the `vocabulary` key of an already-`JSON.parse`d `.agent-org/project.json`. PURE: a test drives
 * every refusal with a plain object, the discipline `parseProjectDeclaration` holds itself to.
 * It refuses, it never defaults: a missing or mistyped field is refused, naming it.
 * @param parsed the whole parsed JSON document
 */
export function parseVocabulary(parsed: unknown): Readonly<Vocabulary> {
  const { vocabulary, labels, prefixes, milestones, templateFields } = sectionsOf(parsed);
  return Object.freeze({
    labels: labelsOf(labels),
    prefixes: prefixesOf(prefixes),
    milestones: milestonesOf(milestones),
    lanesFile: requiredString(vocabulary, "lanesFile", "vocabulary."),
    templateFields: templateFieldsOf(templateFields),
    fleetQuestion: requiredString(vocabulary, "fleetQuestion", "vocabulary."),
    resources: readResources(vocabulary),
  });
}

function sectionsOf(parsed: unknown) {
  if (!isObject(parsed)) throw new ProjectDeclarationRefusal({ field: "(file)", reason: `it must be a JSON object, not ${describe(parsed)}`, source: SOURCE });
  const vocabulary = requiredObject(parsed, "vocabulary", "");
  const labels = requiredObject(vocabulary, "labels", "vocabulary.");
  const prefixes = requiredObject(vocabulary, "prefixes", "vocabulary.");
  const milestones = requiredObject(vocabulary, "milestones", "vocabulary.");
  const templateFields = requiredObject(vocabulary, "templateFields", "vocabulary.");
  return { vocabulary, labels, prefixes, milestones, templateFields };
}

function labelsOf(labels: Record<string, unknown>): Readonly<Labels> {
  return Object.freeze({
    backlog: requiredString(labels, "backlog", "vocabulary.labels."),
    needsChairman: requiredString(labels, "needsChairman", "vocabulary.labels."),
    outOfRelease: requiredString(labels, "outOfRelease", "vocabulary.labels."),
    blocked: requiredString(labels, "blocked", "vocabulary.labels."),
  });
}

function prefixesOf(prefixes: Record<string, unknown>): Readonly<Prefixes> {
  return Object.freeze({
    lane: requiredString(prefixes, "lane", "vocabulary.prefixes."),
    session: requiredString(prefixes, "session", "vocabulary.prefixes."),
    answer: requiredString(prefixes, "answer", "vocabulary.prefixes."),
  });
}

function milestonesOf(milestones: Record<string, unknown>): Readonly<Milestones> {
  return Object.freeze({
    roadToVersionOne: requiredString(milestones, "roadToVersionOne", "vocabulary.milestones."),
    outOfRelease: requiredString(milestones, "outOfRelease", "vocabulary.milestones."),
  });
}

function templateFieldsOf(templateFields: Record<string, unknown>): Readonly<TemplateFields> {
  return Object.freeze({
    acceptance: requiredString(templateFields, "acceptance", "vocabulary.templateFields."),
    closes: requiredString(templateFields, "closes", "vocabulary.templateFields."),
    fleet: requiredString(templateFields, "fleet", "vocabulary.templateFields."),
  });
}

/**
 * @param holder the object that holds the field
 * @param name the field's name
 * @param path where the field sits, for the refusal's message
 */
function requiredString(holder: Record<string, unknown>, name: string, path: string) {
  if (!Object.hasOwn(holder, name)) throw new ProjectDeclarationRefusal({ field: `${path}${name}`, reason: "it is missing", source: SOURCE });
  const value = holder[name];
  if (typeof value !== "string" || value === "") {
    throw new ProjectDeclarationRefusal({ field: `${path}${name}`, reason: `it must be a non-empty string, not ${describe(value)}`, source: SOURCE });
  }
  return value;
}

/**
 * `vocabulary.resources`: an ABSENT list reads as empty -- a project with no fleet or lab has none of its own, and adds to no floor
 * the tool enforces itself, because every entry here is a11ign's alone.
 * @param vocabulary the `vocabulary` key of the declaration
 */
function readResources(vocabulary: Record<string, unknown>): ResourcePattern[] {
  if (!Object.hasOwn(vocabulary, "resources")) return [];
  const list = vocabulary.resources;
  if (!Array.isArray(list)) {
    throw new ProjectDeclarationRefusal({ field: "vocabulary.resources", reason: `it must be a list, not ${describe(list)}`, source: SOURCE });
  }
  return list.map((entry, index) => resourceOf(entry, index));
}

function resourceOf(entry: unknown, index: number): ResourcePattern {
  const at = `vocabulary.resources[${index}]`;
  if (!isObject(entry)) throw new ProjectDeclarationRefusal({ field: at, reason: `it must be an object, not ${describe(entry)}`, source: SOURCE });
  const pattern = requiredString(entry, "pattern", `${at}.`);
  const reason = requiredString(entry, "reason", `${at}.`);
  const named = Object.hasOwn(entry, "named") ? entry.named : false;
  if (typeof named !== "boolean") throw new ProjectDeclarationRefusal({ field: `${at}.named`, reason: `it must be a boolean, not ${describe(named)}`, source: SOURCE });
  return { pattern: regexpOf(pattern, at), reason, named };
}

function regexpOf(pattern: string, at: string): RegExp {
  try {
    return new RegExp(pattern);
  } catch (cause) {
    throw new ProjectDeclarationRefusal({ field: `${at}.pattern`, reason: "it is not a regular expression", source: SOURCE, options: { cause } });
  }
}

/**
 * @param holder the object that holds the field
 * @param name the field's name
 * @param path where the field sits, for the refusal's message
 */
function requiredObject(holder: Record<string, unknown>, name: string, path: string) {
  if (!Object.hasOwn(holder, name)) throw new ProjectDeclarationRefusal({ field: `${path}${name}`, reason: "it is missing", source: SOURCE });
  const value = holder[name];
  if (!isObject(value)) throw new ProjectDeclarationRefusal({ field: `${path}${name}`, reason: `it must be an object, not ${describe(value)}`, source: SOURCE });
  return value;
}

/**
 * What a ticket-only run reads (`isTicketOnlyHost`): the project's GitHub labels and files, which a ticket worker never touches. Parsed through
 * `parseVocabulary`, so its shape is checked like a declared one.
 */
function ticketOnlyVocabulary(): Readonly<Vocabulary> {
  return parseVocabulary({ vocabulary: {
    labels: { backlog: "backlog", needsChairman: "needs:chairman", outOfRelease: "out-of-release", blocked: "blocked" },
    prefixes: { lane: "lane:", session: "session:", answer: "answer:" },
    milestones: { roadToVersionOne: "Road to version one", outOfRelease: "Out of release" },
    lanesFile: "docs/lane-ownership.json",
    templateFields: { acceptance: "Acceptance", closes: "Closes", fleet: "Fleet" },
    fleetQuestion: "Does the acceptance need the fleet or the lab",
    resources: [],
  } });
}

const vocabulary = homeVocabulary();

export const {
  labels: {
    backlog: BACKLOG_LABEL,
    needsChairman: NEEDS_CHAIRMAN_LABEL,
    outOfRelease: OUT_OF_RELEASE_LABEL,
    blocked: BLOCKED_LABEL,
  },
} = vocabulary;
export const LANE_PREFIX = vocabulary.prefixes.lane;
/** `lane:any`: the sentinel `laneLabelsFor` (`row-file.ts`) assigns when a Region touches no lane's
 * paths -- CODE'S OWN answer, never a value `docs/lane-ownership.json` declares, so it is a constant
 * built from the prefix rather than a sixth field. */
export const LANE_ANY_LABEL = `${LANE_PREFIX}any`;
export const SESSION_PREFIX = vocabulary.prefixes.session;
export const ANSWER_PREFIX = vocabulary.prefixes.answer;
export const ROAD_TO_VERSION_ONE_MILESTONE = vocabulary.milestones.roadToVersionOne;
export const OUT_OF_RELEASE_MILESTONE = vocabulary.milestones.outOfRelease;
export const LANES_FILE_PATH = vocabulary.lanesFile;
export const {
  templateFields: {
    acceptance: ACCEPTANCE_FIELD,
    closes: CLOSES_FIELD,
    fleet: FLEET_FIELD,
  },
} = vocabulary;
export const FLEET_QUESTION = vocabulary.fleetQuestion;
export const RESOURCES = vocabulary.resources;
