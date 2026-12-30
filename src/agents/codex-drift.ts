/**
 * A leaf: it and the modules of `codex-drift/` import only `node:` modules, each other and types, as `host-pnpm.ts` does: `host-units/` resolves the project it serves when it is imported, so a check that needs only a binary's output and a config file can be asked without one.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { askerFor, runProgram } from "../codex-drift/ask-codex.ts";
import { daemonVersionsOf } from "../codex-drift/daemon-report.ts";
import { readDeclaredFeatures } from "../codex-drift/declared-features.ts";
import { driftFindings } from "../codex-drift/disagreement.ts";
import { featureDefaultsOfBuilds } from "../codex-drift/feature-defaults.ts";
import type { CodexDriftOptions, Finding } from "./codex-drift.types.ts";

/**
 * Do the Codex CLI and the Codex daemon agree? They are two programs on two release schedules: the daemon updates itself while the CLI stays where it was installed, so builds a few releases apart can disagree on feature defaults.
 * It only reads and never writes: declaring a flag is a ruling for a person, so the remedy names the line to add. The daemon's build is the `managedCodexPath` its own `version` output names, so a daemon on a release this check has never seen is still asked.
 * @param deps the host's home and the two readers
 * @param deps.home the host's home, which this leaf does not resolve itself
 * @param deps.run returns a program's stdout and throws as `execFileSync` does (`code: "ENOENT"` for a program that is not there)
 * @param deps.readCodexConfig reads the text of the Codex config file at a path, from the file system by default
 */
export function codexClientDaemonDrift({ home, run = runProgram, readCodexConfig = (path: string) => readFileSync(path, "utf8") }: CodexDriftOptions): Finding[] {
  const config = join(home, ".codex", "config.toml");
  const asked = askerFor(home, run);

  const running = daemonVersionsOf({ home, asked });
  if ("findings" in running) return running.findings;
  const { cliVersion, appServerVersion, managedCodexPath } = running.versions;

  const { client, daemon } = featureDefaultsOfBuilds({ asked, home, managedCodexPath });
  const { declared, configNote, configFinding } = readDeclaredFeatures(config, readCodexConfig);
  return driftFindings({ unit: "codex", config, configNote, configFinding, client, daemon, declared, cliVersion, appServerVersion });
}
