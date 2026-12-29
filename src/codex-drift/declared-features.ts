/** The features the Codex config declares, and the finding when the config cannot be read. */
import type { ConfigReader, Finding } from "../agents/codex-drift.types.ts";
import { causeOf } from "./ask-codex.ts";
import type { DeclaredFeatures, DeclaredReading } from "./declared-features.types.ts";

/**
 * The features the config declares, with what the read said when it did not succeed: a missing file declares nothing (`configNote` says so), and an unreadable one is a finding.
 * @param config the path of the Codex config file
 * @param readCodexConfig reads the text of the file at a path
 */
export function readDeclaredFeatures(config: string, readCodexConfig: ConfigReader): DeclaredFeatures {
  const read = declaredFeaturesOf(config, readCodexConfig);
  if ("declared" in read) return { declared: read.declared, configNote: "", configFinding: null };
  if ((read.cause as NodeJS.ErrnoException).code === "ENOENT") {
    return { declared: new Set<string>(), configNote: ` (\`${config}\` does not exist, so nothing is declared)`, configFinding: null };
  }
  return { declared: new Set<string>(), configNote: "", configFinding: unreadableConfigFinding(config, read.cause) };
}

function declaredFeaturesOf(config: string, readCodexConfig: ConfigReader): DeclaredReading {
  try {
    return { declared: codexDeclaredFeatures(readCodexConfig(config)) };
  } catch (error) {
    return { cause: error };
  }
}

function unreadableConfigFinding(config: string, cause: unknown): Finding {
  return { unit: config, problem: "CODEX CONFIG UNREADABLE", manualFix: true,
    detail: `\`${config}\` could not be read (${causeOf(cause)}), so which feature defaults it declares is UNKNOWN rather than all of them.` };
}

/**
 * THE FEATURES A CODEX CONFIG DECLARES, read from the `[features]` table: a `name = true|false` key, a dotted `a.b = ...` key, and a
 * `[features.a]` sub-table's `b = ...` (which is feature `a.b`). A line scan and not a TOML parser, as `codexTrustedProjects` is: a
 * spelling it does not find reads as undeclared, which is the safe way to be wrong. A key whose value is not a boolean is not a
 * declaration of a feature.
 * @param text the text of the Codex config file
 */
export function codexDeclaredFeatures(text: string): Set<string> {
  const declared = new Set<string>();
  let prefix: string | null = null;
  for (const line of text.split("\n")) {
    const header = /^\s*\[(.*)\]\s*(?:#.*)?$/.exec(line);
    if (header !== null) prefix = prefixOfTable(header[1].trim());
    else if (prefix !== null) addDeclaredKey(declared, prefix, line);
  }
  return declared;
}

function addDeclaredKey(declared: Set<string>, prefix: string, line: string): void {
  const key = /^\s*(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_.-]+))\s*=\s*(?:true|false)\s*(?:#.*)?$/.exec(line);
  if (key !== null) declared.add(`${prefix}${key[1] ?? key[2] ?? key[3]}`);
}

function prefixOfTable(table: string): string | null {
  if (table === "features") return "";
  if (table.startsWith("features.")) return `${table.slice("features.".length).replaceAll(/["']/g, "")}.`;
  return null;
}
