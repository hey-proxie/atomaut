// @ts-check
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { projectRootOrRefuse } from "../lib/settings-root.ts";
import { HOME_SETTINGS, ProjectDeclarationRefusal } from "./project-config.ts";
import { CLAUDE_EFFORTS } from "../worker-profile.ts";

const SOURCE = ".agent-org/project.json";

/**
 * @param value the parsed JSON value to test
 * @returns whether it is a plain object, not an array or `null`
 */
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const describe = (value: unknown) => (value === null ? "null" : Array.isArray(value) ? "an array" : `a ${typeof value}`);

/**
 * The names of the roles `sessions.json` marks `persistent`, in file order: a seat that is never cleared, whatever its `role`.
 * The names are read from the roster, not typed in code, and are role facts like `drain` and `spare`: none names a pane, pid or workspace.
 * An unreadable roster throws; a caller that can fail open says so itself.
 *
 * @param path the roster file; a parameter so a test can hand it a fixture
 */
export function persistentRoles(path: string | URL = roleBriefPath("sessions.json").absolute): string[] {
  return persistentEntries(path).map((s) => s.name);
}

/**
 * A named role brief's path, relative to the settings root and absolute: `join`ed against the declared directory.
 * A missing directory is refused here, where the field is read, not left to a bare `ENOENT` from whichever file a caller reads first.
 *
 * @param name the brief's file name, e.g. `engineer.md` or `sessions.json`
 * @param root the project's settings root (its checkout unless the host keeps them apart)
 */
export function roleBriefPath(name: string, root: string = HOME_SETTINGS): { relative: string; absolute: string; } {
  const dir = homeRolesDir(root);
  const absoluteDir = join(root, dir);
  if (!existsSync(absoluteDir)) {
    throw new ProjectDeclarationRefusal({ field: "roles.dir", reason: `\`${dir}\` does not exist at ${root}`, source: `${root}/${SOURCE}` });
  }
  return { relative: `${dir}/${name}`, absolute: join(absoluteDir, name) };
}

/**
 * The project's role-briefs directory, relative to the settings root (what a prompt names, what `existsSync` checks against).
 * It refuses a malformed or missing declaration and never falls back to a default. It re-reads the declaration rather than making `project-config.ts`'s strict reader take a field it does not otherwise need.
 * The tool ships no role brief: each project supplies its own directory and briefs, or has none.
 *
 * @param root the project's settings root
 */
export function homeRolesDir(root: string = HOME_SETTINGS): string {
  const path = `${projectRootOrRefuse(root, "the project's role briefs (roles in .agent-org/project.json)")}/${SOURCE}`;
  return parseRolesDir(declarationOf(path));
}

function declarationOf(path: string): unknown {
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
 * Parse `.agent-org/project.json`'s `roles` key, PURE: a test drives every refusal with a plain object,
 * as `project-vocabulary.ts`'s `parseVocabulary` does.
 * @param parsed the whole parsed JSON document
 * @returns the role-briefs directory, relative to the project root
 */
export function parseRolesDir(parsed: unknown): string {
  if (!isObject(parsed)) throw new ProjectDeclarationRefusal({ field: "(file)", reason: `it must be a JSON object, not ${describe(parsed)}`, source: SOURCE });
  if (!Object.hasOwn(parsed, "roles")) throw new ProjectDeclarationRefusal({ field: "roles", reason: "it is missing", source: SOURCE });
  const roles = parsed.roles;
  if (!isObject(roles)) throw new ProjectDeclarationRefusal({ field: "roles", reason: `it must be an object, not ${describe(roles)}`, source: SOURCE });
  const dir = roles.dir;
  if (typeof dir !== "string" || dir === "") {
    throw new ProjectDeclarationRefusal({ field: "roles.dir", reason: `it must be a non-empty string, not ${describe(dir)}`, source: SOURCE });
  }
  return dir;
}

/** A persistent seat's roster entry: its name and brief, the launch fields it MAY declare, and why one of them was refused. */
export type PersistentEntry = {
  name: string;
  brief?: string;
  /** a model id or alias, passed to `--model` */
  model?: string;
  /** one of {@link CLAUDE_EFFORTS}, passed to `--effort` */
  effort?: string;
  /** the WINDOW `--autocompact` takes, which compacts about `AUTO_COMPACT_TRIGGER_MARGIN_TOKENS` below it, NOT the trigger itself */
  autocompact?: number;
  /** set when a declared field is malformed: it names the entry and the field, and the seat is not started with a default in its place */
  refusal?: string;
};

/** A model id or alias as `--model` takes one (`sonnet`, `claude-haiku-5-5`, `opus[1m]`): no whitespace, and never a leading `-`, which would be read as a flag. */
const MODEL_VALUE = /^[A-Za-z0-9][A-Za-z0-9._[\]:-]*$/;

/**
 * The persistent entries with the brief each names and the launch fields each declares, for the step that STARTS a seat from it.
 * `model`, `effort` and `autocompact` are optional, and a seat that declares none starts as it always did. A malformed one is neither a default
 * nor a throw: the entry comes back with `refusal` naming it, so only that seat is not started, since a throw would read as an unreadable roster and stop every seat.
 * A seat with a refusal still counts as persistent ({@link persistentRoles}), so `host:check` goes on naming it absent.
 *
 * @param path the roster file
 */
export function persistentEntries(path: string | URL = roleBriefPath("sessions.json").absolute): PersistentEntry[] {
  const { live } = (JSON.parse(readFileSync(path, "utf8")) as { live: { name: string, persistent?: boolean, brief?: string, model?: unknown, effort?: unknown, autocompact?: unknown }[] });
  return live.filter((s) => s.persistent === true).map((entry) => {
    const { name, brief } = entry;
    const refusal = launchFieldRefusal(entry);
    if (refusal !== null) return { name, brief, refusal };
    const { model, effort, autocompact } = entry as { model?: string; effort?: string; autocompact?: number };
    return { name, brief, ...(model !== undefined && { model }), ...(effort !== undefined && { effort }), ...(autocompact !== undefined && { autocompact }) };
  });
}

/**
 * Why a declared launch field is malformed, or `null` when it is absent or well-formed. An absent field is the seat's default and never a refusal.
 *
 * @param entry the roster entry, its launch fields not yet checked
 * @param entry.name the roster entry's name, as the refusal names it
 * @param entry.model the `model` field as declared, or absent
 * @param entry.effort the `effort` field as declared, or absent
 * @param entry.autocompact the `autocompact` field as declared, or absent
 */
function launchFieldRefusal(entry: { name: string; model?: unknown; effort?: unknown; autocompact?: unknown }): string | null {
  const where = `roster entry \`${entry.name}\``;
  const { model, effort, autocompact } = entry;
  if (model !== undefined && !(typeof model === "string" && MODEL_VALUE.test(model))) {
    return `${where}: \`model\` must be a model id such as \`claude-haiku-5-5\`, not ${JSON.stringify(model)}.`;
  }
  if (effort !== undefined && !(typeof effort === "string" && CLAUDE_EFFORTS.includes(effort))) {
    return `${where}: \`effort\` must be one of ${CLAUDE_EFFORTS.join(", ")}, not ${JSON.stringify(effort)}.`;
  }
  return autocompactRefusal(where, autocompact);
}

function autocompactRefusal(where: string, autocompact: unknown): string | null {
  const isInvalidAutocompact = autocompact !== undefined && !(typeof autocompact === "number" && Number.isInteger(autocompact) && autocompact > 0);
  if (isInvalidAutocompact) {
    return `${where}: \`autocompact\` must be a positive whole number of tokens (the window \`--autocompact\` takes), not ${JSON.stringify(autocompact)}.`;
  }
  return null;
}
