/**
 * #3533: IS THE ORG RUNNING THE LATEST `agent-org`? MEASURED, NOT ASSUMED. The host ran `v0.22.0` from 19:12Z (#3443) while a11ign's repository still pinned `^0.7.0`,
 * locked at `0.7.8`: two versions of one tool and nothing reading it, until #3507's config read refused. #3443 scoped the repository pin out and the follower (#3450)
 * could not cross a `0.x` minor, so the gap was invisible by construction: the only version anybody read was the tool checkout's own (`liveToolVersion`, for the
 * board's line), and nothing compared it to anything.
 *
 * THREE READINGS, EACH AN INDEPENDENT FACT ABOUT A RUNNER, compared with ONE newest release tag read from the tool's REMOTE (the checkout may itself be behind):
 *   tool       the release tag the host's `tool` checkout sits at (or "at no release" and its commit): what the tick, the units and `atomaut <cmd>` run.
 *   worktree   for each worktree of each declared project, the `version` `node_modules/agent-org/package.json` resolves to through the symlink a worktree's
 *              `node_modules` is, or none. Before the removal row (#3534) that reads `0.7.8` everywhere; after it, none, and a copy that RETURNS is the signal.
 *   ci         the version the last completed `ci.yml` run on `main` ran: the lockfile's at that run's commit, else the line the resolver step printed.
 *
 * PURE FIRST: {@link agreement} takes every fact INJECTED (the tag list, the clock, each runner's version) so the test states the cases, and BOTH `host:check`
 * (`host-units.mjs`) and the org-health tick (`org-health.ts`) print {@link agreementReport} of ONE result, which is what keeps them from disagreeing.
 *
 * EACH READING IS A MODULE in `tool-version-agreement/`: the tool (`tool-reading.ts`), the worktrees (`worktree-readings.ts`), CI (`ci-reading.ts`, with its memo in `ci-run-memo.ts`), and the
 * newest tag they are compared with (`release-tags.ts`). This file gathers them and is the CLI.
 *
 * THE SIGNAL IS STATELESS: it fires when a reading differs from the newest tag AND the newest tag is older than one release cycle ({@link releaseCycleMs}), so a
 * runner waiting for its next tick is never a signal, and a runner that was unreadable is NAMED as unread, never counted as agreeing.
 */
import { dirname } from "node:path";

import { mirrorPath, UPDATE_INTERVAL_SECONDS } from "../../install/tool-copy/tool-versions.ts";
import { agreement, agreementReport, MS_PER_MINUTE } from "../test-runs/runner-comparison.ts";
import type { AgreementInput } from "../test-runs/runner-comparison.types.ts";
import type { FactsOptions, HostDeclaration } from "./tool-version-agreement.types.ts";
import { ciFact } from "./tool-version-agreement/ci-reading.ts";
import { memoFile } from "./tool-version-agreement/ci-run-memo.ts";
import { MS_PER_SECOND, readRemoteTags } from "./tool-version-agreement/release-tags.ts";
import { installedLinkOf, readInstalledTool, readToolCheckout } from "./tool-version-agreement/tool-reading.ts";
import { worktreeFacts } from "./tool-version-agreement/worktree-readings.ts";

export { agreement, agreementReport } from "../test-runs/runner-comparison.ts";

/**
 * HOW LONG `release.yml` TAKES TO TAG A MERGE: NINE MINUTES (#3443: "a merge is live when `release.yml` tags it, about nine minutes later"). Measured 2026-10-04 on
 * the tool's own history: 66 tags, median gap between releases 10.9 minutes, shortest 25 seconds, longest 12.3 hours. THE GAP BETWEEN RELEASES IS NOT THE CYCLE: a cycle of
 * one median gap would fire on every tick; the cycle is how long a runner takes to FOLLOW a tag, which is the update path's own latency.
 */
export const TAG_LAG_MINUTES = 9;

/**
 * THE RELEASE CYCLE: THE TAG LAG, PLUS ONE UPDATE INTERVAL, PLUS ONE MORE. `current` moves on the `auto-update` timer
 * ({@link UPDATE_INTERVAL_SECONDS}), so it can trail a new tag by tag lag + one interval, and one more interval is the slack.
 * 9 + 10 + 10 = 29 minutes.
 * @returns milliseconds
 */
export const releaseCycleMs = (): number => TAG_LAG_MINUTES * MS_PER_MINUTE + 2 * UPDATE_INTERVAL_SECONDS * MS_PER_SECOND;

/**
 * THE CLI, `node src/lib/versions/tool-version-agreement.ts [--json]`: the whole reading for the host this runs on. `--json` is what the gate's org-health read calls in a CHILD, so the
 * history readers stay out of the gate's import closure (`host-units.mjs`'s `jsonReport` is the precedent), and it prints the RESULT, not the text, so the tick formats it with the
 * same {@link agreementReport}. A host that declares no tool has no tool checkout to compare: not asked, which `--json` says so the tick does not read it as a clear.
 */
export async function main() {
  const { homeHostConfig, stateEntryPath } = await import("../../host/host-config.ts");
  const host = homeHostConfig();
  if (host.tool === undefined) {
    process.stdout.write(process.argv.includes("--json") ? `${JSON.stringify({ asked: false })}\n` : "atomaut versions: NOT CHECKED -- this host declares no `tool`.\n");
    return;
  }
  const now = Date.now();
  const memo = memoFile(stateEntryPath("tool-version-ci-logs.json", { host }));
  const result = agreement(readFacts({ tool: host.tool, home: host.home, primary: host.primary, projects: host.projects }, { now, memo }));
  process.stdout.write(process.argv.includes("--json") ? `${JSON.stringify({ now, result })}\n` : agreementReport(result, now));
}

/**
 * EVERY FACT, FROM THE MACHINE: the host's tool, each worktree of each declared project, and the last CI run of the PRIMARY project. A project's repository that cannot be named is
 * an unread CI reading, never an omitted one. On a host with an installed `current` the tool is that release ({@link readInstalledTool}), not the checkout, and the cycle is {@link releaseCycleMs}.
 * The tags and the tool's history are then read from the install's own mirror, since a release folder is no git checkout and `tool` may be the link to one (HEY-400).
 * @param host the host's declaration
 * @param host.tool the tool checkout
 * @param host.home the agent-org home the install lives under
 * @param host.primary the primary project's id
 * @param host.projects the declared projects
 * @param options the readers' seams
 * @param options.now the clock
 * @param options.cycle the release cycle, a seam for a test
 * @param options.installed the installed tool's `current` link, false when there is none; a seam for a test
 * @param options.memo the memo of finished CI runs' logs
 */
export function readFacts(host: HostDeclaration, { now = Date.now(), cycle, installed: installedOption = installedLinkOf(host.home) ?? false, memo }: FactsOptions = {}): AgreementInput {
  const installed = installedOption === false ? null : installedOption;
  const history = installed === null ? host.tool : mirrorPath(dirname(installed));
  const { tags, newestCutAt } = readRemoteTags({ tool: history });
  const toolRunner = installed === null ? readToolCheckout(host) : readInstalledTool(installed);
  const runners = [toolRunner, ...host.projects.flatMap((project) => worktreeFacts(project.checkout))];
  const primary = host.projects.find((project) => project.id === host.primary) ?? host.projects[0];
  if (primary !== undefined) runners.push(ciFact(primary.checkout, history, memo));
  const cycleMs = cycle === undefined ? releaseCycleMs() : cycle();
  return { now, tags, newestCutAt, runners, cycleMs };
}
