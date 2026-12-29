/**
 * The finding for runners that are behind the newest `agent-org` release, and the reading that finding is made from.
 */
import { homeHostConfig, stateEntryPath } from "../../host/host-config.ts";
import { memoFile } from "../../lib/versions/tool-version-agreement/ci-run-memo.ts";
import { agreement, agreementReport, readFacts } from "../../lib/versions/tool-version-agreement-program.ts";
import type { Finding } from "./index.types.ts";
import type { ToolVersionReading, ToolVersionReadingOptions } from "./tool-version-findings.types.ts";

/**
 * The finding when some runner is behind, which is the signal.
 * @param reading the reading `readToolVersionAgreement` made, or null when the host declares no tool
 */
export function toolVersionFindings(reading: ReturnType<typeof readToolVersionAgreement>): Finding[] {
  if (reading === null || reading.result.signals.length === 0) return [];
  return [{ unit: "atomaut versions", problem: "RUNNERS NOT ON THE NEWEST RELEASE", runnerVersions: true, detail: agreementReport(reading.result, reading.now) }];
}

/**
 * #3533: WHICH `agent-org` RELEASE EVERY RUNNER RUNS, read from the machine: the tool checkout, each worktree's resolved copy and the last `ci.yml` run, against the newest release tag of the
 * tool's remote. `null` is a host that declares no tool (nothing to compare). It is NOT part of `--json`: that is the gate's instrument and the org-health tick reads the same comparison itself
 * (`readToolAgreement`), so a finding here would wake a session twice for one fact. Both call `lib/versions/tool-version-agreement.ts`, so the two print one reading.
 * @param [deps] @returns {{ now: number, result: ReturnType<typeof agreement> } | null}
 * @param deps.host the HostConfig
 * @param deps.now the number
 * @param deps.facts the ReturnType
 */
export function readToolVersionAgreement({ host = homeHostConfig(), now = Date.now(), facts }: ToolVersionReadingOptions = {}): ToolVersionReading | null {
  if (host.tool === undefined) return null;
  const memo = memoFile(stateEntryPath("tool-version-ci-logs.json", { host }));
  return { now, result: agreement(facts ?? readFacts({ tool: host.tool, home: host.home, primary: host.primary, projects: host.projects }, { now, memo })) };
}
