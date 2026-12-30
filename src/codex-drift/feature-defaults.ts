/** The feature defaults each Codex build prints, and where the two differ. */
import { join } from "node:path";

import type { AskerAnswer, Finding } from "../agents/codex-drift.types.ts";
import type { BooleanSetting, DifferingDefault, FeatureDefaultsOfBuildsOptions, FeatureDefaultsPair, NoteDifferingOptions } from "./feature-defaults.types.ts";

export function featureDefaultsOfBuilds({ asked, home, managedCodexPath }: FeatureDefaultsOfBuildsOptions): FeatureDefaultsPair {
  const client = featureDefaultsOf("CLI", asked("codex", ["features", "list"]));
  const daemon = featureDefaultsOf("daemon", asked(daemonProgramOf(home, managedCodexPath), ["features", "list"]));
  return { client, daemon };
}

function daemonProgramOf(home: string, managedCodexPath: unknown): string {
  return typeof managedCodexPath === "string" && managedCodexPath !== ""
    ? managedCodexPath : join(home, ".codex", "packages", "app-server-daemon", "current", "bin", "codex");
}

function featureDefaultsOf(who: string, read: AskerAnswer): Map<string, boolean> | Finding {
  if ("text" in read) return codexFeatureDefaults(read.text);
  return { unit: "codex", problem: "CODEX FEATURES UNREADABLE", manualFix: true,
    detail: `\`features list\` of the ${who} build ${"absent" in read ? "is not there" : `failed (${read.failure})`}, so its feature `
      + "defaults were not read and whether they agree is UNKNOWN rather than yes." };
}

/**
 * THE FEATURE DEFAULTS A `codex features list` PRINTS: `<name>  <stage>  <default>`, the stage being one or two words
 * (`stable`, `under development`), so the name is the first token and the default the LAST. A line whose last token is
 * not `true` or `false` is not a feature and is skipped.
 * @param text the output of `codex features list`
 */
export function codexFeatureDefaults(text: string): Map<string, boolean> {
  const defaults = new Map<string, boolean>();
  for (const line of text.split("\n")) {
    const setting = booleanSettingOf(line);
    if (setting !== null) defaults.set(setting.name, setting.value);
  }
  return defaults;
}

function booleanSettingOf(line: string): BooleanSetting | null {
  const tokens = line.trim().split(/\s+/);
  const value = tokens.at(-1);
  const isBooleanSetting = tokens.length >= 2 && /^[A-Za-z0-9_.-]+$/.test(tokens[0]) && (value === "true" || value === "false");
  return isBooleanSetting ? { name: tokens[0], value: value === "true" } : null;
}

/**
 * The feature defaults the client and the daemon both hold and hold differently, the client's first: a flag one build does not list is not a disagreement.
 * @param need whose defaults are compared
 * @param need.client the CLI's feature defaults, or its unreadable finding
 * @param need.daemon the daemon's feature defaults, or its unreadable finding
 * @returns the differing defaults
 */
export function differingDefaults({ client, daemon }: FeatureDefaultsPair): DifferingDefault[] {
  const differing: DifferingDefault[] = [];
  if (client instanceof Map && daemon instanceof Map) noteDifferingFlags({ client, daemon, differing });
  return differing;
}

function noteDifferingFlags({ client, daemon, differing }: NoteDifferingOptions): void {
  const clientDefaults = [...client].toSorted(([a], [b]) => (a < b ? -1 : (a > b ? 1 : 0)));
  for (const [flag, clientDefault] of clientDefaults) {
    const daemonDefault = daemon.get(flag);
    if (daemonDefault !== undefined && daemonDefault !== clientDefault) differing.push({ flag, client: clientDefault, daemon: daemonDefault });
  }
}
