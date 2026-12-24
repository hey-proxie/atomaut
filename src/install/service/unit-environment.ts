// @ts-check
/**
 * The environment a registered unit already carries (HEY-179): what `update` keeps when it rewrites the unit.
 *
 * A UNIT'S `PATH` AND `GH_CONFIG_DIR` ARE THE PERSON'S, not the updater's: `atomaut start <service>` wrote them from the environment it ran in. An update run from a shell with another `PATH` must not
 * rewrite and restart every service for that reason alone, so `tool-migrate.ts` reads them back from the unit on disk and writes them again. This file reads what `unitFor` writes (`escapeXml` and
 * `systemdQuoted` in `service/unit-files.ts`); `unit-environment.test.ts` round-trips one through the other, so a change to either quoting fails there.
 */
import type { Unit } from "../service.ts";

/** The variables a unit sets. */
export type UnitEnvironment = Readonly<Record<string, string>>;

const XML_ENTITIES: Readonly<Record<string, string>> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"" };
const SYSTEMD_ESCAPES: Readonly<Record<string, string>> = { "\\\\": "\\", "\\\"": "\"", "%%": "%", "$$": "$" };

/** `text` with the XML entities `escapeXml` writes read back, in one pass so `&amp;lt;` is `&lt;`. */
const unescapeXml = (text: string): string => text.replace(/&(?:amp|lt|gt|quot);/g, (entity) => XML_ENTITIES[entity] ?? entity);

/** `text` with the escapes `systemdQuoted` writes read back, in one pass. */
const unescapeSystemd = (text: string): string => text.replace(/\\\\|\\"|%%|\$\$/g, (escape) => SYSTEMD_ESCAPES[escape] ?? escape);

/**
 * The environment written in the registered `unit`, read through `read`. A systemd timer has none: the oneshot service it starts (`unit.companion`) does, so that is read.
 * @param unit the unit as `unitFor` describes it now
 * @param read a file's text, or null when it cannot be read
 * @returns the variables, `{}` for a unit that sets none, or null when the file cannot be read
 */
export function unitEnvironment(unit: Pick<Unit, "manager" | "path" | "companion" | "interval">, read: (path: string) => string | null): UnitEnvironment | null {
  const path = unit.interval && unit.companion !== null ? unit.companion.path : unit.path;
  const text = read(path);
  if (text === null) return null;
  return unit.manager === "launchd" ? launchdEnvironment(text) : systemdEnvironment(text);
}

/**
 * The `<key>`/`<string>` pairs of the plist's `EnvironmentVariables` dict.
 * @param text the plist
 */
function launchdEnvironment(text: string): UnitEnvironment {
  const dict = /<key>EnvironmentVariables<\/key>\s*<dict>([\s\S]*?)<\/dict>/.exec(text)?.[1] ?? "";
  const pairs = [...dict.matchAll(/<key>([^<]*)<\/key>\s*<string>([^<]*)<\/string>/g)];
  return Object.fromEntries(pairs.map(([, key, value]) => [unescapeXml(key ?? ""), unescapeXml(value ?? "")]));
}

/**
 * The `Environment="KEY=VALUE"` lines of a systemd service.
 * @param text the service file
 */
function systemdEnvironment(text: string): UnitEnvironment {
  const lines = [...text.matchAll(/^Environment="((?:[^"\\]|\\.)*)"$/gm)];
  const assignments = lines.map(([, quoted]) => unescapeSystemd(quoted ?? "")).filter((assignment) => assignment.includes("="));
  return Object.fromEntries(assignments.map((assignment) => [assignment.slice(0, assignment.indexOf("=")), assignment.slice(assignment.indexOf("=") + 1)]));
}
