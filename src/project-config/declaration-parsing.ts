// @ts-check
/**
 * What a project declaration's text says: every field read, and refused by name when it is missing or malformed. PURE: no file is read; the reading of
 * the file, and the choice of which project's file, are `../project/project-config.ts`'s.
 */
import type { CodeRepository, ProjectDeclaration, Tracker } from "../project/project-config.types.ts";
import { checkRepository, describe, isObject, ProjectDeclarationRefusalError, requiredField, requiredString } from "./declaration-field-reads.ts";
import type { DeclarationParts, KeyedEntry, ListEntrySource, ListSource } from "./declaration-parsing.types.ts";
import { readDora } from "./dora-reading.ts";
import { readLeakPatterns } from "./leak-pattern-reading.ts";
import { readRouting } from "./routing-reading.ts";

export const PROJECT_DECLARATION_PATH = ".agent-org/project.json";

/**
 * The variable that names the host file. `host-config.ts` owns it (`HOST_CONFIG_ENV`) and imports THIS module, so this one
 * cannot import it back: the name is written here too, and `standalone-candidate.test.ts` pins that the two agree.
 */
export const HOST_ENV = "ATOMAUT_HOST";

/** The only `schema` this reader understands. An unknown one REFUSES: it is the one version coupling (ADR 0040, decision 3). */
export const SUPPORTED_SCHEMA = 1;

const KEY_PATTERN = /^[a-z0-9-]*$/;
const ENDS_IN_DIGITS = /-\d+$/;

/**
 * Parse one declaration's text. PURE: no file is read, so a test drives every refusal with a string.
 * The FIRST tracker and the FIRST code repository are the project's own (decision 2: the empty key belongs to the primary
 * project's first of each), so `repo`, `boardOwner` and `boardNumber` are those entries' values.
 * @param text the declaration's JSON text
 * @param source what to call it in a refusal, the file's path by default
 */
export function parseProjectDeclaration(text: string, source: string = PROJECT_DECLARATION_PATH): Readonly<ProjectDeclaration> {
  const parsed = parseDeclarationJson(text, source);
  if (!isObject(parsed)) throw new ProjectDeclarationRefusalError({ field: "(file)", reason: `it must be a JSON object, not ${describe(parsed)}`, source: source });
  const schema = requiredField({ holder: parsed, name: "schema", path: "", source });
  if (schema !== SUPPORTED_SCHEMA) {
    throw new ProjectDeclarationRefusalError({ field: "schema", reason: `${JSON.stringify(schema)} is not a schema this reader knows (${SUPPORTED_SCHEMA})`, source: source });
  }
  const tracker = readList({ declaration: parsed, listName: "tracker", source, readEntry: (entry, at) => readTracker(entry, at, source) });
  const code = readList({ declaration: parsed, listName: "code", source, readEntry: (entry, at) => readCode(entry, at, source) });
  return declarationFrom({ parsed, source, tracker, code });
}

function declarationFrom({ parsed, source, tracker, code }: DeclarationParts): Readonly<ProjectDeclaration> {
  return Object.freeze({
    schema: SUPPORTED_SCHEMA,
    tracker,
    code,
    leakPatterns: readLeakPatterns(parsed, source),
    dora: readDora(parsed, source),
    offerMilestones: readOfferMilestones(parsed, source),
    routing: readRouting(parsed, source),
    ...primaryFieldsOf(tracker, code),
  });
}

function primaryFieldsOf(tracker: Tracker[], code: CodeRepository[]) {
  return { repo: code[0].repo, boardOwner: tracker[0].board.owner, boardNumber: tracker[0].board.number };
}

function parseDeclarationJson(text: string, source: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new ProjectDeclarationRefusalError({ field: "(file)", reason: "it is not valid JSON", source: source }, { cause: error });
  }
}

/**
 * The entries of one list, each read by `readEntry`, with every key checked and unique WITHIN the list. (A tracker and a
 * code repository may share a key -- a11ign's are both empty -- because they are different lists of different things.)
 * @template T
 * @param options the list to read, and how each entry is read
 * @param options.declaration the Record
 * @param options.listName the name of the list read from the declaration
 * @param options.source what to call the declaration in a refusal
 * @param options.readEntry reads one entry, given where it sits in the declaration
 * @returns
 */
function readList<T>({ declaration, listName, source, readEntry }: ListSource<T>): Array<T & KeyedEntry> {
  const list = requiredField({ holder: declaration, name: listName, path: "", source });
  if (!Array.isArray(list)) throw new ProjectDeclarationRefusalError({ field: listName, reason: `it must be a list, not ${describe(list)}`, source: source });
  if (list.length === 0) throw new ProjectDeclarationRefusalError({ field: listName, reason: "it is empty; a project has at least one", source: source });
  const seen: Set<string> = new Set();
  return list.map((entry, index) => readListEntry({ entry, index, listName, source, readEntry, seen }));
}

function readListEntry<T>({ entry, index, listName, source, readEntry, seen }: ListEntrySource<T>): T & KeyedEntry {
  const at = `${listName}[${index}]`;
  if (!isObject(entry)) throw new ProjectDeclarationRefusalError({ field: at, reason: `it must be an object, not ${describe(entry)}`, source: source });
  const read = readEntry(entry, at);
  checkKey(`${at}.key`, read.key, source);
  if (seen.has(read.key)) {
    const which = read.key === "" ? "the EMPTY key is declared twice" : `key \`${read.key}\` is declared twice`;
    throw new ProjectDeclarationRefusalError({ field: `${at}.key`, reason: `${which} in \`${listName}\``, source: source });
  }
  seen.add(read.key);
  return read;
}

/**
 * Refuses a key outside `[a-z0-9-]` or one ending in `-<digits>`. A name is `<role>-<key>-<n>`, so a key ending in digits would let one name parse two ways (decision 2),
 * and refusing it where every key enters lets every later reader trust the key.
 * @param field the path of the key in the declaration, which a refusal names
 * @param key the key to check
 * @param source what to call the declaration in a refusal
 */
function checkKey(field: string, key: string, source: string) {
  if (!KEY_PATTERN.test(key)) {
    throw new ProjectDeclarationRefusalError({ field: field, reason: `key \`${key}\` must be [a-z0-9-] or empty`, source: source });
  }
  if (ENDS_IN_DIGITS.test(key)) {
    throw new ProjectDeclarationRefusalError({ field: field, reason: `key \`${key}\` ends in -<digits>, so a name built from it would parse two ways`, source: source });
  }
}

/**
 * @param entry the entry as the declaration wrote it
 * @param at where the entry sits in the declaration, such as `code[0]`, for a refusal
 * @param source what to call the declaration in a refusal
 */
function readCode(entry: Record<string, unknown>, at: string, source: string) {
  const key = requiredString({ holder: entry, name: "key", path: `${at}.`, source });
  const repository = requiredString({ holder: entry, name: "repo", path: `${at}.`, source });
  checkRepository(`${at}.repo`, repository, source);
  return { key, repo: repository };
}

/**
 * @param entry the entry as the declaration wrote it
 * @param at where the entry sits in the declaration, such as `tracker[0]`, for a refusal
 * @param source what to call the declaration in a refusal
 */
function readTracker(entry: Record<string, unknown>, at: string, source: string) {
  const { key, repo } = readCode(entry, at, source);
  const board = requiredField({ holder: entry, name: "board", path: `${at}.`, source });
  if (!isObject(board)) throw new ProjectDeclarationRefusalError({ field: `${at}.board`, reason: `it must be an object, not ${describe(board)}`, source: source });
  const owner = requiredString({ holder: board, name: "owner", path: `${at}.board.`, source });
  if (owner === "") throw new ProjectDeclarationRefusalError({ field: `${at}.board.owner`, reason: "it is empty", source: source });
  const number = requiredField({ holder: board, name: "number", path: `${at}.board.`, source });
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number < 1) {
    throw new ProjectDeclarationRefusalError({ field: `${at}.board.number`, reason: `it must be a positive integer, not ${JSON.stringify(number)}`, source: source });
  }
  return { key, repo, board: { owner, number } };
}

/**
 * #4524: THE CHAIRMAN'S MILESTONE RANKING for the gate's offer hierarchy, primary milestone first: each entry names a milestone by its number or its title
 * (a string either way, so a later tracker's project identifier fits the same list). An ABSENT field reads as an empty list, for the reason `leakPatterns` does: it
 * orders offers and answers no question about WHICH project this is, and with no ranking every row is in the same tier as before. A PRESENT field is held to the
 * rule of every other: a list of non-empty strings, none twice, since a milestone ranked twice has no single rank.
 * @param declaration the parsed declaration object
 * @param source what to call it in a refusal
 */
function readOfferMilestones(declaration: Record<string, unknown>, source: string): string[] {
  if (!Object.hasOwn(declaration, "offerMilestones")) return [];
  const list = declaration.offerMilestones;
  if (!Array.isArray(list)) throw new ProjectDeclarationRefusalError({ field: "offerMilestones", reason: `it must be a list, not ${describe(list)}`, source: source });
  for (const [index, entry] of list.entries()) {
    if (typeof entry !== "string" || entry === "") throw new ProjectDeclarationRefusalError({ field: `offerMilestones[${index}]`, reason: "it must be a non-empty string naming a milestone", source: source });
  }
  const repeated = list.find((entry, index) => list.indexOf(entry) !== index);
  if (repeated !== undefined) throw new ProjectDeclarationRefusalError({ field: "offerMilestones", reason: `\`${repeated}\` is ranked twice`, source: source });
  return list;
}
