/**
 * Whether the Codex config trusts every clone the host declares, read from its `[projects."<path>"]` tables.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { homeHostConfig } from "../../host/host-config.ts";
import type { HostConfig } from "../shipped-unit-texts-and-declarations.ts";
import type { Finding } from "./finding-types.ts";

/**
 * DOES THE REVIEWER'S CODEX TRUST EVERY CLONE `host.json` DECLARES (#3702)? A keyed reviewer starts in `clones.<key>`, and a Codex that
 * does not trust that directory blocks at startup (`agent_not_ready`), so the pull request behind it has no reviewer and the tick repeats
 * the line. `~/.codex/config.toml` is outside every repository and each entry was added by hand: `toolchain`'s clone was declared by
 * #3578 and sat untrusted for over an hour.
 *
 * READS AND NEVER WRITES, and says so in its remedy: a `trust_level = "trusted"` entry lets Codex load that repository's project
 * configuration for a reviewer running with `approval_policy = "never"`, so it is a grant a ruling makes per repository, not a tool's
 * act (`product-manager`, #3702). A host with no `clones` has nothing to check; an absent or unreadable config is a finding that
 * says which, because absent is not "trusts everything" and unreadable is not "trusts nothing".
 * @param [deps] @returns {Finding[]}
 * @param deps.host the HostConfig
 * @param deps.readCodexConfig the function
 */
export function codexTrustDrift(deps: { host?: HostConfig; readCodexConfig?: (path: string) => string; } = {}): Finding[] {
  const host = deps.host ?? homeHostConfig();
  const { readCodexConfig = (path: string) => readFileSync(path, "utf8") } = deps;
  const clones = Object.entries(host.clones ?? {});
  if (clones.length === 0) return [];
  const config = join(host.home, ".codex", "config.toml");
  const { trusted, unknown } = codexTrustIn(config, readCodexConfig);
  return clones.filter(([, clone]) => !trusted.has(clone)).map(([key, clone]) => untrustedCloneFinding({ key, clone, config, unknown }));
}

function untrustedCloneFinding({ key, clone, config, unknown }: { key: string; clone: string; config: string; unknown: string | null; }): Finding {
  return { unit: clone, problem: "CLONE NOT TRUSTED BY CODEX", manualFix: true,
    detail: `\`clones.${key}\` is declared in host.json and \`${config}\` ${unknown === null ? "has no `trust_level = \"trusted\"` table for it"
      : `could not vouch for it: ${unknown}`}, so a Codex reviewer for \`${key}\` is blocked at startup and its pull request has no reviewer (#3702). `
      + `This check edits nothing: trusting a repository is a ruling per repository. Once ruled, add \`[projects."${clone}"]\` with `
      + "`trust_level = \"trusted\"` for that exact path and nothing wider." };
}

function codexTrustIn(config: string, readCodexConfig: (path: string) => string): { trusted: Set<string>; unknown: string | null } {
  try {
    return { trusted: codexTrustedProjects(readCodexConfig(config)), unknown: null };
  } catch (cause) {
    const unknown = (cause as NodeJS.ErrnoException).code === "ENOENT" ? "it does not exist" : `it could not be read (${(cause as Error).message})`;
    return { trusted: new Set(), unknown };
  }
}

/**
 * THE PATHS A CODEX CONFIG TRUSTS, read from `[projects."<path>"]` tables whose `trust_level` is `"trusted"` (#3702). A line scan and not
 * a TOML parser: the tool has none, and the only shape Codex writes for a project is that table header. A path in another spelling
 * (an inline table, a dotted key) is simply not found, which reads as untrusted and is the safe way to be wrong.
 * @param text @returns {Set<string>}
 */
export function codexTrustedProjects(text: string): Set<string> {
  const trusted = new Set<string>();
  let current: string | null = null;
  for (const line of text.split("\n")) {
    current = scanCodexLine(line, current, trusted);
  }
  return trusted;
}

function scanCodexLine(line: string, current: string | null, trusted: Set<string>): string | null {
  const header = /^\s*\[(.*)\]\s*(?:#.*)?$/.exec(line);
  if (header !== null) {
    return projectOfHeader(header[1]);
  }
  if (current !== null && /^\s*trust_level\s*=\s*(?:"trusted"|'trusted')\s*(?:#.*)?$/.test(line)) {
    trusted.add(current);
  }
  return current;
}

function projectOfHeader(headerText: string): string | null {
  const project = /^projects\.(?:"([^"]*)"|'([^']*)')$/.exec(headerText.trim());
  return project === null ? null : (project[1] ?? project[2]);
}
