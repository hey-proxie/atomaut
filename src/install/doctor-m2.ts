/**
 * Split out of `src/install/doctor.ts` so every part stays within 500 lines (max-lines burndown, module 44 declarations).,Moved: HEALTH_FIXES, PROVIDER_LABEL, REFUSED_BY_HOST, aliasRepair, cloneCheckOf, cloneKeyChecks, cloneRepair, connectorEdits, connectorsRepair, declaredOrWhy, drawChecks, escapeRegExp, failed, fixHostFile, fixOf, fixUiBuild, herdrRow, hostHistoryChecks, installRepair, isRecord, launcherCheck, longWaitFix, loopChecks, missingCloneCheck, missingCloneRow, namedBlock, ok, pinnedHerdrStep, plannedOrWhy, pnpmCheck, preflightChecks, repositoryCloneChecks, reviewerStartsCheck, rewrittenCopies, rewroteInPlace, rowText, runVersionChecks, startRuns, terminalAddressRepair, textOrNull, uiBuildCheck, unbuiltCheck, withRepair, writerCheck. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { type TicketSettings } from "../ticket-mode/settings.ts";
import { type ProviderBlock } from "../ticket-mode/providers.ts";
import type { Repair, RepairRuns } from "../plugins/manifest.ts";
import { pullLabel } from "../ticket-mode/board-view/pull-label.ts";
import { type LongWait } from "../ticket-mode/board-view/long-waits.ts";
import { type HealthFlag } from "../ticket-mode/health-flags.ts";
import { loopMinutesPath } from "../ticket-mode/loop-minutes.ts";
import { loopRows } from "./doctor-loop.ts";
import { hostCheckHistoryPath } from "./host-check-history.ts";
import { hostHistoryRows } from "./doctor-host-history.ts";
import { drawRows } from "./doctor-draws.ts";
import { pageDrawsPath } from "../ticket-mode/page-draws-file.ts";
import { describeMoves, planHostFix, writeHostFix, type HostFix } from "./migrate-host.ts";
import { runPreflights, shellPreflight } from "../ticket-mode/preflight.ts";
import { notProvidedWhy, providesSkill } from "../ticket-mode/plugin-contract.ts";
import { type PluginProblems } from "../ticket-mode/plugins.ts";
import { readOrNull, TOOL_ROOT } from "./paths.ts";
import { isReleaseTag } from "../lib/release-tag.ts";
import { COREPACK_FIXES, TOOL_PNPM_VERSION } from "./pnpm.ts";
import { type ServiceName, type ServiceState } from "./service.ts";
import { describeInstalled, describeMissing, type InstalledPlugin } from "./herdr-upkeep.ts";
import {
  guardedRepair, messageOf, needsFix, programRepair, type RepairSeams,
} from "./doctor-repair.ts";
import type { Edit } from "../ticket-mode/json-edit.ts";
import { handInstallCommand, TOOL_HERDR_VERSION } from "./herdr-install.ts";
import { type UiSource } from "./ui-asset.ts";
import { fetchMissingUiBuild } from "./tool-install.ts";
import { type PluginCopy, type RunVersion } from "../ticket-mode/queue/queue-pins.ts";
import { DEFAULT_TERMINAL_PORT, terminalAddress } from "./terminal.ts";
import { cloneOfDeclared, repositoryOfClone, type DeclaredRepository } from "../declared-clone.ts";
import { reviewerInstance, reviewerSeat } from "../review-attribution.ts";
import {
  RUNNER_COMMAND, herdrInstallRepair, namedWriters, notClonedBecause, refusedClone, writingOf,
} from "./doctor-m1.ts";
import type { Check, DoctorDeps } from "./doctor-m1.ts";

/** What a service's start holds back for: a start of a service that is not running, a restart of a running instance, or nothing (a restart of another running service). */
export function startRuns(name: ServiceName, state: ServiceState): RepairRuns | undefined {
  if (state !== "running") return "start";
  return name === "instance" ? "restart" : undefined;
}

export const PROVIDER_LABEL: Readonly<Record<ProviderBlock, string>> = {
  tracker: "tracker",
  codeHost: "code host",
  publish: "publisher",
  reviewer: "reviewer",
  exposure: "exposure",
};

/**
 * The repair of a declared repository with no clone (A11-500): cloned beside the others and recorded in `clones`, as the board clones one a plan names. A clone the code host refuses is the account's to grant, so that
 * failure says it is left for a person (`access`); any other failure (a timeout, a folder taken) is said as it is.
 */
/** What git says when the code host refuses the account a clone: not found (a private repository it cannot see), denied, or an authentication failure. */
const REFUSED_BY_HOST = /not found|denied|permission|authentication|could not read username|\b40[13]\b/i;

/** The `launcher`'s row: where it is when it is on PATH, else the failure and the fix that puts it there. */
export function launcherCheck(launcher: string | null): Check {
  return launcher === null
    ? failed("launcher", "`atomaut` is not on PATH", `add its directory to PATH: export PATH="$HOME/.local/bin:$PATH" in your shell's rc file`)
    : ok("launcher", launcher);
}

/** The old keys' repair (A11-144): each moved into its provider block, the old file kept beside it. One repair for every alias row, so it runs once. `--dry-run` previews the moves and the diff. */
export function aliasRepair(path: string): Repair {
  const moved = async (options: { dryRun: boolean }) => {
    const fixed = await fixHostFile(path, { ...options, now: new Date() });
    return { ok: !fixed.refused, line: fixed.lines.join("\n") };
  };
  return { says: "move the old keys into tickets.providers, keeping the old host file beside it", run: () => moved({ dryRun: false }), preview: () => moved({ dryRun: true }) };
}

/**
 * One FAIL row for each `clones` entry whose key is no repository (A11-360): not a declared repository's key or name, and its git remote names none. Such an alias is read as a repository name by whatever lists the clone's
 * pull requests, and a name that is no repository is a listing that always fails. A host whose declaration cannot be read is told by {@link repositoryCloneChecks}, so it has none here.
 */
export async function cloneKeyChecks(settings: TicketSettings | null, deps: DoctorDeps): Promise<Check[]> {
  if (settings === null || deps.cloneRemotes === undefined) return [];
  const code = await deps.declaredRepositories().catch(() => null);
  if (code === null) return [];
  const cloneRemote = await deps.cloneRemotes(settings.clones);
  return Object.entries(settings.clones).filter(([key, path]) => repositoryOfClone(key, path, { code, remote: cloneRemote }) === undefined).map(([key, path]) =>
    failed(`clone ${key}`, `\`${key}\` in \`clones\` is no repository: it is no declared key or name, and the origin of ${path} names none`, `remove \`${key}\` from \`clones\` in the host file, or list the clone under its repository's name`));
}

/**
 * One row for each repository the project declares (A11-292): a reviewer of its pull requests must find its clone. The reviewer's seat is named for the repository's KEY (`reviewer-<key>-<n>`) and
 * the clone is found from what that label reads back as, so a key the label cannot carry (`.github`, a key ending in `-<digits>`) is a repository whose pull requests are never reviewed, and a
 * declared repository with no clone under its key or its name is the same. The primary is reviewed from the tick's own checkout and needs no clone, so it has no row. A machine with no project
 * (a ticket-only host, `diagnose` asks nothing of it) declares no repository, so it has none; a declaration that cannot be read is one row that says so.
 */
export async function repositoryCloneChecks(settings: TicketSettings | null, deps: DoctorDeps): Promise<Check[]> {
  if (settings === null) return [];
  const read = await declaredOrWhy(deps);
  if ("why" in read) return [failed("repository clones", `the project's repositories cannot be read (${read.why})`, "fix project.json, or set ATOMAUT_HOST to the host file of the project")];
  const { code } = read;
  const rows: Check[] = [];
  for (const declared of code.filter(({ key }) => key !== "")) rows.push(await cloneCheckOf(declared, code, settings.clones, deps));
  return rows;
}

async function declaredOrWhy(deps: DoctorDeps): Promise<{ code: readonly DeclaredRepository[] } | { why: string }> {
  try {
    return { code: await deps.declaredRepositories() };
  } catch (err) {
    return { why: messageOf(err) };
  }
}

/** The row for one declared repository: its key must read back from the reviewer's label, and a clone must be listed under the key or the repository's name. */
async function cloneCheckOf({ key, repo }: DeclaredRepository, code: readonly DeclaredRepository[], clones: TicketSettings["clones"], deps: Pick<DoctorDeps, "repairs" | "currentRepositoryName">): Promise<Check> {
  const name = `clone of ${repo}`;
  const label = reviewerSeat({ repoKey: key, number: 1 });
  const read = reviewerInstance(label)?.key;
  if (read !== key) {
    return failed(name, `its key \`${key}\` does not survive a reviewer's label: \`${label}\` reads back as ${read === undefined ? "no reviewer" : `the key \`${read}\``}, so no pull request of ${repo} is reviewed`,
      `give ${repo} a key of lower-case letters, digits and hyphens that does not end in \`-<digits>\`, in \`code\` of project.json`);
  }
  const found = cloneOfDeclared(clones, key, code);
  if ("tried" in found) return missingCloneCheck({ repo, tried: found.tried }, clones, deps);
  if (!isAbsolute(found.clone)) return failed(name, `${found.clone} is not an absolute path`, "name the clone by its absolute path in `clones` of the host file");
  return ok(name, `${found.clone}, found from the reviewer label \`${label}\``);
}

/**
 * The row for a declared repository with no clone. A repository the code host now knows by another name has been moved (a transfer or a rename), and cloning it from the old name brings back the hold the transfer check
 * put on it (HEY-247), so the row says where it went and its repair clones nothing. A host that did not answer is not "has not moved": nothing is cloned on this pass, and the next asks again.
 * @param missing the declared repository and the keys its clone was looked for under
 * @param clones the host file's clones
 * @param deps the repair seams, and the code host's answer about a repository's current name
 * @returns the row
 */
async function missingCloneCheck(missing: Readonly<{ repo: string; tried: readonly string[] }>, clones: TicketSettings["clones"], deps: Pick<DoctorDeps, "repairs" | "currentRepositoryName">): Promise<Check> {
  const { repo } = missing;
  const { repairs } = deps;
  const plain = withRepair(missingCloneRow(missing), repairs === undefined ? undefined : cloneRepair(repo, clones, repairs));
  const answer = await deps.currentRepositoryName?.(repo).catch(() => null);
  const why = answer === undefined ? null : notClonedBecause(repo, answer);
  if (why === null) return plain;
  const fix = answer === null ? plain.fix : `remove or rename ${repo} in \`code\` of project.json (it is ${answer} now)`;
  return withRepair({ ...plain, detail: `${plain.detail}; ${why}`, fix }, repairs === undefined ? undefined : refusedClone(repo, why));
}

/**
 * The failing row for a declared repository that no clone of the host file answers to.
 * @param missing the declared repository and the keys its clone was looked for under
 * @returns the row, with no repair
 */
function missingCloneRow(missing: Readonly<{ repo: string; tried: readonly string[] }>): Check {
  const { repo, tried } = missing;
  return failed(`clone of ${repo}`, `host.json \`clones\` has no clone for ${repo} under ${tried.map((key) => `\`${key}\``).join(" or ")}, so a reviewer of it has no checkout`,
    `add \`"${tried[tried.length - 1]}": "<absolute path of the clone>"\` to \`clones\` in the host file`);
}

function cloneRepair(repo: string, clones: TicketSettings["clones"], repairs: RepairSeams): Repair {
  return {
    says: `clone ${repo} beside the other clones and add it to \`clones\` in the host file`,
    run: async () => {
      try {
        return { ok: true, line: `cloned ${repo}, held under \`${await repairs.cloneRepository(repo, clones)}\`` };
      } catch (err) {
        const why = String((err as Error)?.message ?? err).split("\n")[0];
        return { ok: false, line: `${REFUSED_BY_HOST.test(why) ? "left for a person (access): " : ""}the clone of ${repo} failed: ${why}` };
      }
    },
  };
}

/**
 * The `reviewer starts` row (A11-241): green while herdr refuses no start, red naming each pull request, its head, how many starts in a row it refused, and herdr's reason, which is the fix. Null where there is no reviewer to
 * start: the provider is none or switched off. The board tries again on every sweep, so a refusal that is mended elsewhere (a herdr upgrade, a codex trust entry) clears by itself.
 */
export function reviewerStartsCheck(settings: TicketSettings, deps: DoctorDeps): Check | null {
  const { provider, enabled } = settings.providers.blocks.reviewer;
  if (!enabled || provider === "none") return null;
  const refused = deps.reviewerRefusals(settings.stateDir);
  if (refused.length === 0) return ok("reviewer starts", "herdr has refused no reviewer start");
  const times = (count: number) => (count === 1 ? "once" : `${count} times`);
  const detail = refused.map(({ url, head, count, reason }) => `${pullLabel(url)} at ${head.slice(0, 8)} refused ${times(count)}: ${reason}`).join("; ");
  return failed("reviewer starts", detail, `${refused[0].reason}: fix what herdr says, and the board starts the reviewer again on its next sweep`);
}

/**
 * The ticket writer (A11-94). Always informational when `tickets.writer` is absent, which hides New ticket on the board. When it is named, it fails
 * if no `tickets.connectors` entry lets a worker read a ticket of the tracker plugin (its `readTools`), since the writer checks for duplicates that way, and says whether Grill is on.
 * Its skill is checked against the contract of the plugin that provides it (A11-139), never against the words of the instruction: a plugin's contract
 * that does not provide the skill fails it, and one that provides it says which plugin does.
 */
export function writerCheck(settings: TicketSettings | null, plugins: PluginProblems | null, deps: DoctorDeps): Check {
  if (settings === null) return ok("ticket writer", "not checked: the host file did not parse");
  if (settings.writer === null) return ok("ticket writer", "no: New ticket is hidden, since tickets.writer is not named");
  const writing = writingOf(settings);
  if (typeof writing === "string") return failed("ticket writer", `yes, but ${writing}`, "name a tracker plugin that declares writer tooling in tickets.providers.tracker");
  const reads = settings.connectors.some((pattern) => writing.readTools.some((tool) => new RegExp(pattern).test(tool)));
  if (!reads) {
    return withRepair(failed("ticket writer", `yes, but no tickets.connectors entry lets it read a ${writing.label} ticket, so it cannot check a new ticket for duplicates`,
      `run \`atomaut onboard\`, which names the ${writing.label} reads in tickets.connectors`), connectorsRepair(writing.readTools, deps));
  }
  const grill = settings.terminal === null ? "Grill is off until tickets.terminal is named" : "Grill is on";
  const writers = namedWriters(settings, plugins);
  if (writers.length === 0) return ok("ticket writer", `yes: New ticket is shown, and ${grill}; its skill is not checked against a plugin's contract`);
  const unprovided = writers.find(({ contract, ref }) => !providesSkill(contract, ref));
  if (unprovided !== undefined) {
    const why = notProvidedWhy(unprovided.entry, unprovided.ref);
    return failed("ticket writer", why, fixOf(why));
  }
  return ok("ticket writer", `yes: New ticket is shown, and ${grill}; its skill is provided by ${writers[0].entry}`);
}

/** The fix a `why` sentence ends with: what follows its last colon, since each one says what is wrong and then how to fix it (A11-140). */
export function fixOf(why: string): string {
  const colon = why.lastIndexOf(": ");
  return colon < 0 ? why : why.slice(colon + 2);
}

/** The ticket writer's repair (A11-500): the tracker's read tools named in its connectors, as onboard names them, each as a pattern that lets exactly that tool through. */
function connectorsRepair(readTools: readonly string[], deps: DoctorDeps): Repair | undefined {
  const { repairs } = deps;
  if (repairs === undefined) return undefined;
  const patterns = readTools.map((tool) => `^${escapeRegExp(tool)}$`);
  return guardedRepair(`add ${patterns.join(", ")} to the tracker's connectors in the host file`, () => {
    const backup = repairs.editHostFile((host) => connectorEdits(host, patterns));
    return backup === null ? "the host file already names them" : `added ${patterns.join(", ")} to the tracker's connectors, and the old host file is kept at ${backup}`;
  });
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The edits that add each of `patterns` the host file lacks to every list the tracker's connectors are read from: the tracker block's `connectors` and the old `tickets.connectors`, each that is a list, so the two
 * never come to differ. With neither, a new `connectors` in the tracker block, which must name its `provider`. None when every pattern is there. THROWS on a host with no such block: a block with no `provider` is one
 * the settings reader refuses, and onboard is what writes it.
 */
export function connectorEdits(host: Readonly<Record<string, unknown>>, patterns: readonly string[]): Edit[] {
  const tickets = isRecord(host.tickets) ? host.tickets : {};
  const tracker = namedBlock(host, "tracker");
  const inBlock = ["tickets", "providers", "tracker", "connectors"];
  const lists: [string[], readonly unknown[]][] = [
    ...(Array.isArray(tracker?.connectors) ? [[inBlock, tracker.connectors] as [string[], readonly unknown[]]] : []),
    ...(Array.isArray(tickets.connectors) ? [[["tickets", "connectors"], tickets.connectors] as [string[], readonly unknown[]]] : []),
  ];
  if (lists.length === 0) {
    if (tracker === null) throw new Error("the host file has no tracker block that names its provider to add the connectors to: run `atomaut onboard`, which writes it");
    lists.push([inBlock, []]);
  }
  return lists.flatMap(([path, list]) => {
    const missing = patterns.filter((pattern) => !list.includes(pattern));
    return missing.length === 0 ? [] : [{ path, value: [...list, ...missing] }];
  });
}

/** Install and update run one pinned pnpm through corepack beside node, a corepack on PATH, or `npm exec`; a machine where none can start it can install nothing. */
export function pnpmCheck(deps: DoctorDeps): Check {
  const { version, via } = deps.pnpmVersion();
  if (version === TOOL_PNPM_VERSION) return ok("pnpm", `${version} through ${via}, which install and update use`);
  const addCorepack = `or add corepack with \`${COREPACK_FIXES[0]}\` or \`${COREPACK_FIXES[1]}\``;
  if (via === null) return failed("pnpm", `pnpm ${TOOL_PNPM_VERSION} cannot run: there is no corepack beside node or on PATH, and no npm to run \`npm exec\` with`, `run \`${COREPACK_FIXES[0]}\` or \`${COREPACK_FIXES[1]}\``);
  const detail = version === null ? `pnpm ${TOOL_PNPM_VERSION} cannot run through ${via}` : `pnpm ${TOOL_PNPM_VERSION} was asked for and ${version} answered`;
  return failed("pnpm", detail, `run \`${RUNNER_COMMAND[via]}\` to see why, ${addCorepack}`);
}

/**
 * The `herdr` row: the path of the `herdr` on PATH (`found`), or the failure that onboard and `doctor --fix` mend.
 * @param found where `which("herdr")` found it, or null
 * @param deps the platform, CPU and environment the hand command names, and the repairs that install herdr
 */
export function herdrRow(found: string | null, deps: Pick<DoctorDeps, "platform" | "arch" | "env" | "repairs">): Check {
  if (found !== null) return ok("herdr", found);
  return withRepair(failed("herdr", "`herdr` is not on PATH", `run \`atomaut onboard\`, which installs herdr ${TOOL_HERDR_VERSION}, or by hand: \`${handInstallCommand(deps.platform, deps.arch, deps.env)}\``), herdrInstallRepair(deps));
}

/**
 * The board UI's build (A11-191). It is `ok` when the build `/` serves is there (A11-190's own lookup, so the two cannot disagree), and `ok` when this version ships none; it FAILS when the running
 * version's release ships one and none is found (A11-266): `/` shows its missing-build page, which is a broken board whatever the instance's calls answer. A version folder is fixed by `atomaut update`,
 * which fetches the build the release carries; the main channel has no release to fetch from; a checkout builds it.
 */
export function uiBuildCheck(deps: DoctorDeps): Check {
  const { found, declared, looked, version } = deps.uiBuild();
  if (found !== null) return ok("ui build", `/ is served from ${found}`);
  if (!declared) return ok("ui build", "this version ships no UI build");
  const detail = `${version ?? "this version"} should have a UI build and none is in ${looked}, so / shows the missing-build page`;
  const { repairs } = deps;
  if (version === null) return withRepair(failed("ui build", detail, "run `pnpm ui:build`"), repairs === undefined ? undefined : programRepair(repairs, { file: "pnpm", args: ["ui:build"], cwd: TOOL_ROOT }));
  // Main was chosen as the channel, and leaving it is that person's choice: no repair moves the channel.
  if (!isReleaseTag(version)) return failed("ui build", detail, "main has no release to fetch a UI build from: run `atomaut update --channel release`, which moves to the newest release");
  return withRepair(failed("ui build", detail, "run `atomaut doctor --fix`, which fetches it now (or `atomaut update`)"), repairs === undefined ? undefined : {
    says: "fetch the UI build the running release carries",
    run: () => {
      const fetched = repairs.fetchUiBuild();
      return Promise.resolve({ ok: !fetched.failed, line: fetched.line });
    },
  });
}

/** The board UI's build fetched now (2026-10-26): the running release's missing build. Returns the line to print and whether it failed. `doctor --fix` runs the same fetch as the row's repair (A11-500). */
export function fixUiBuild(root: string = TOOL_ROOT, ui?: UiSource): { line: string; failed: boolean } {
  const fetched = fetchMissingUiBuild(root, ui);
  return { line: `ui build: ${fetched.line}`, failed: fetched.failed };
}

/**
 * Each command of `tickets.preflight`, run now as the pool runs it before a start: a pass, or a failure with what the command printed, since a run starts only
 * while all of them pass. Nothing is run, and nothing said, on a host that names none. One command at a time, each its own line.
 */
export async function preflightChecks(settings: TicketSettings | null, deps: DoctorDeps): Promise<Check[]> {
  const exec = deps.preflight ?? shellPreflight;
  const checks: Check[] = [];
  for (const command of settings?.preflight ?? []) {
    const result = await runPreflights([command], exec);
    checks.push(result.ok ? ok(`preflight ${command.name}`, "passes, so runs may start")
      : failed(`preflight ${command.name}`, result.reason, "fix what it says: the board starts no run while it fails"));
  }
  return checks;
}

/** What ends a long wait: the ticket it waits on moving, or, when that ticket cannot move by itself, a person finishing or removing it, or the relation or run that holds the wait. */
export function longWaitFix({ kind, on, holder }: LongWait): string {
  const ends = kind === "files" ? `remove the run holding the files` : `remove the blocker relation in the tracker`;
  if (!holder.moves) return `${on} cannot move by itself: finish it, or ${ends}`;
  return kind === "files" ? `it ends when ${on} lets go of the files; press Start anyway on the run's card to run it beside ${on}` : `it ends when ${on} is done; if it should not block, ${ends}`;
}

/** The last hour of the instance's event loop and page reads (HEY-28), from the minutes it keeps in the state directory `settings` names, read through `deps`, so with no key and after a restart. */
export function loopChecks(settings: TicketSettings | null, deps: DoctorDeps): Check[] {
  if (settings === null) return [];
  const path = loopMinutesPath(settings.stateDir);
  return loopRows(textOrNull(deps, path), deps.now(), path);
}

/** What `host:check` said after each update of the last 7 days (HEY-37), from the history the update keeps, read through `deps`. */
export function hostHistoryChecks(deps: DoctorDeps): Check[] {
  const path = hostCheckHistoryPath(deps.env, deps.home);
  return hostHistoryRows(textOrNull(deps, path), deps.now(), path);
}

/** The last hour of the draw times the pages reported (HEY-30), from the file `ticket:ui` keeps them in under the state directory `settings` names, read through `deps` as the loop rows are. */
export function drawChecks(settings: TicketSettings | null, deps: DoctorDeps): Check[] {
  if (settings === null) return [];
  const path = pageDrawsPath(settings.stateDir);
  return drawRows(textOrNull(deps, path), deps.now(), path);
}

export function textOrNull(deps: DoctorDeps, file: string): string | null {
  try {
    return deps.readFile(file);
  } catch {
    return null;
  }
}

/** What a person does about each figure `healthFlags` flags, said on its WARN row. */
export const HEALTH_FIXES: Readonly<Record<HealthFlag["figure"], string>> = {
  loop: "`GET /api/health` names the calls that held the loop (`blocking`); a synchronous `gh` or `git` on the board's thread is the usual one",
  calls: "a service that fails one call in a hundred is sick or unreachable from this machine; `ticket:serve` says each failure in its log",
  watchdog: "the watchdog's record is `tickets/watchdog.json` in the state directory; each restart is a line of the watchdog's log (`journalctl --user -u atomaut-watchdog` on Linux, `~/.atomaut/logs/watchdog.log` on macOS) with the figure that tripped it",
  reviewers: "each restart is a line of the board's reviewer log (`board_log kind=reviewer`) that says a fresh reviewer was started; a restart followed by a review from the first reviewer is a false end (A11-519)",
};

/** The versions of atomaut the live and parked runs started on, beside the instance's (A11-169): one row each, or one line when they all agree. Nothing when no run holds a workspace. */
export function runVersionChecks(settings: TicketSettings | null, deps: DoctorDeps): Check[] {
  const runs = deps.runs();
  if (runs === null || runs.length === 0) return [];
  const instance = deps.instanceVersion();
  const checks: Check[] = [];
  const versionOf = (run: RunVersion) => run.toolVersion ?? "a version not recorded";
  if (instance !== null && runs.every((run) => run.toolVersion === instance)) {
    checks.push(ok("run versions", `all ${runs.length === 1 ? "1 run is" : `${runs.length} runs are`} on ${instance}`));
  } else {
    for (const run of runs) checks.push(ok(`run ${run.key}`, `${versionOf(run)} (instance ${instance ?? "unknown"})`));
  }
  const rewritten = rewrittenCopies(runs, deps.pluginCopies(settings?.plugins ?? []));
  checks.push(rewritten.length === 0 ? ok("plugin copy", "no refresh rewrote the folder a live run's session uses")
    : failed("plugin copy", `a refresh rewrote the plugin folder ${rewritten.map(({ key, path }) => `${path} under ${key}`).join(", ")} in place: those sessions now read the new copy`,
      "bump the plugin's version so a refresh lands in a new folder"));
  return checks;
}

/** The runs whose plugin folder now holds another commit than the one they started with: the same install path, a new commit. */
function rewrittenCopies(runs: readonly RunVersion[], now: readonly PluginCopy[]): { key: string; path: string }[] {
  return runs.flatMap((run) => run.pluginCopy.flatMap((copy) => {
    const current = now.find((entry) => entry.plugin === copy.plugin && entry.path === copy.path);
    return rewroteInPlace(copy, current) ? [{ key: run.key, path: copy.path }] : [];
  }));
}

/** Whether `current` is the folder `copy` started with at another commit: the same install path, a new commit, both known. */
const rewroteInPlace = (copy: PluginCopy, current: PluginCopy | undefined): boolean => {
  if (current === undefined || copy.commit === null || current.commit === null) return false;
  return current.commit !== copy.commit;
};

/**
 * What a person does to bring herdr to the version this release pins: restarting it ends every pane, so `atomaut update` never does it (A11-184, ADR 0004). Not `herdr update`, which installs the
 * newest version and not the pin (A11-223).
 */
export const pinnedHerdrStep = (deps: Pick<DoctorDeps, "platform" | "arch" | "env">): string =>
  `at a quiet moment, with no live run on the board, run \`${handInstallCommand(deps.platform, deps.arch, deps.env)}\`, then \`atomaut stop herdr\` and \`atomaut start herdr\`: every pane restarts once`;

/**
 * The row of a herdr plugin whose folder lacks what its build leaves (A11-469): herdr lists it, and it cannot run. Its repair reinstalls it, installing bun first when this machine has none. Inside the update the
 * repair is held, as an `atomaut update` repair is: the update's own upkeep has just reinstalled it, and a second build in the same run would add nothing.
 * @param plugin the plugin as `repo` (`owner/repo`), its copy in plugins.json (`copy`), and the build folders its root lacks (`missing`)
 * @param deps what the repair runs on
 */
export function unbuiltCheck(plugin: Readonly<{ repo: string; copy: InstalledPlugin; missing: readonly string[] }>, deps: Pick<DoctorDeps, "repairs">): Check {
  const { repo, copy, missing } = plugin;
  const row = failed(`herdr plugin ${repo}`, `at ${describeInstalled(copy)}, and its folder ${copy.root} has ${describeMissing(missing)}, so it cannot run`, "run `atomaut doctor --fix`, which installs bun when this machine has none and reinstalls it; `atomaut update` tries that once per release where bun is installed");
  return withRepair(row, installRepair(deps, repo));
}

export const failed = (name: string, detail: string, fix: string): Check => ({ name, ok: false, detail, fix });

/** `check` with `repair` attached, when it failed or warns and there is a repair (A11-500). A passing row carries none. */
export const withRepair = (check: Check, repair: Repair | undefined): Check => (repair === undefined || !needsFix(check) ? check : { ...check, repair });

/** The repair, run with `deps`, that installs the plugin `repo` at `tag`, or repairs the release it is on. It is held inside the update, which has its own rule for when it installs. */
export function installRepair(deps: Pick<DoctorDeps, "repairs">, repo: string, tag?: string): Repair | undefined {
  const { repairs } = deps;
  if (repairs === undefined) return undefined;
  const install = guardedRepair(`reinstall the herdr plugin ${repo}, installing bun first when this machine has none`, () => repairs.reinstallHerdrPlugin(repo, tag));
  return { ...install, runs: "install" };
}

/** `tickets.terminal`'s repair (A11-500): the address onboard writes, this machine's terminal on its default port, in the exposure block where onboard puts it. */
export function terminalAddressRepair(deps: DoctorDeps): Repair | undefined {
  const { repairs } = deps;
  if (repairs === undefined) return undefined;
  const address = terminalAddress(DEFAULT_TERMINAL_PORT);
  return guardedRepair(`write tickets.providers.exposure.terminal as ${address}`, () => {
    const backup = repairs.editHostFile((host) => {
      // A block with no `provider` is one the settings reader refuses: onboard writes the exposure block whole.
      if (namedBlock(host, "exposure") === null) throw new Error("the host file has no exposure block that names its provider to put the terminal in: run `atomaut onboard`, which writes it");
      return [{ path: ["tickets", "providers", "exposure", "terminal"], value: address }];
    });
    return `wrote tickets.providers.exposure.terminal as ${address}, and the old host file is kept at ${backup ?? "no backup"}`;
  });
}

/** The provider block `block` of the host file, when it is one the settings reader takes: an object that names its `provider`. */
function namedBlock(host: Readonly<Record<string, unknown>>, block: ProviderBlock): Readonly<Record<string, unknown>> | null {
  const tickets = isRecord(host.tickets) ? host.tickets : {};
  const found = isRecord(tickets.providers) ? tickets.providers[block] : undefined;
  return isRecord(found) && typeof found.provider === "string" ? found : null;
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);

/** A row as the report prints it: `ok`, `WARN` or `FAIL`, its name and detail, and a failing row's fix on the line below. */
export const rowText = ({ name, ok: passed, detail, fix, warning }: Check): string => {
  if (warning === true) return `WARN  ${name}: ${detail}\n      fix: ${fix}`;
  return passed ? `ok    ${name}: ${detail}` : `FAIL  ${name}: ${detail}\n      fix: ${fix}`;
};

export const ok = (name: string, detail: string): Check => ({ name, ok: true, detail, fix: null });

/**
 * The old keys' repair (A11-144): moves the host file's old keys into the provider blocks, with a backup beside it. `--dry-run` says what it would move and
 * writes nothing. Returns the lines to print, and whether the run was refused. A file with no old key to move is refused too: the only caller repairs a failed row,
 * and moving nothing leaves that row failed, so it is not said to be repaired (A11-500).
 */
async function fixHostFile(path: string, { dryRun, now }: { dryRun: boolean; now: Date }): Promise<{ lines: string[]; refused: boolean }> {
  const text = readOrNull(path);
  if (text === null) return { lines: [`${path} cannot be read`], refused: true };
  const fix = await plannedOrWhy(text);
  if (fix.kind === "unplanned") return { lines: [`${path} is not a host file doctor can migrate: ${fix.reason}`], refused: true };
  if (fix.kind === "nothing") return { lines: [`${path}: ${fix.reason}; nothing is written`], refused: true };
  if (fix.kind === "refused") return { lines: [`${path}: ${fix.reason}`], refused: true };
  const moves = describeMoves(fix.moves).map((line) => `  ${line}`);
  if (dryRun) return { lines: [`${path}: would move, and nothing is written:`, ...moves, "diff:", ...fix.lines], refused: false };
  const backup = writeHostFix(path, text, fix.text, statSync(path).mode & 0o777, now);
  return { lines: [`${path}: moved, and the old file is kept at ${backup}:`, ...moves], refused: false };
}

/** The move planned for a host file's `text`, or `unplanned` with the reason the planner threw. */
async function plannedOrWhy(text: string): Promise<HostFix | { kind: "unplanned"; reason: string }> {
  try {
    return await planHostFix(text);
  } catch (err) {
    return { kind: "unplanned", reason: (err as Error).message };
  }
}
