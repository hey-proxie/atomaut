// @ts-check
import type { DoctorDeps as DoctorDependencies } from "../doctor-dependencies.types.ts";
import { ok, failed, withRepair } from "./check-row.ts";
import type { Check } from "./check-row.types.ts";
import type { ReleaseLag, RewrittenCopy } from "./installed-version-rows.types.ts";
import { updateRepair } from "../atomaut-repairs.ts";
import { isOldCheck, lastCheckOf, HOUR_MS, checkedWords } from "../../update/update-safety.ts";
import { isReleaseTag, compareReleaseTags } from "../../../lib/release-tag.ts";
import type { UpdateStatus } from "../../update/update-safety.types.ts";
import type { RunVersion, PluginCopy } from "../../../ticket-mode/queue/queue-pins.types.ts";
import type { TicketSettings } from "../../../ticket-mode/settings/index.types.ts";

/**
 * The versions of atomaut the live and parked runs started on, beside the instance's (A11-169): one row each, or one line when they all agree. Nothing when no run holds a workspace.
 *
 * @param settings the host's ticket settings, which name the plugins to look at; null when there are none
 * @param dependencies the doctor's dependencies: the runs, the instance's version and the plugin copies
 */
export function runVersionChecks(settings: TicketSettings | null, dependencies: DoctorDependencies): Check[] {
  const runs = dependencies.runs();
  if (runs === null || runs.length === 0) return [];
  const instance = dependencies.instanceVersion();
  const checks = versionRows(runs, instance);
  const copies = dependencies.pluginCopies(settings?.plugins ?? []);
  checks.push(pluginCopyRow(rewrittenCopies(runs, copies)));
  return checks;
}

function versionRows(runs: readonly RunVersion[], instance: ReturnType<DoctorDependencies["instanceVersion"]>): Check[] {
  const checks: Check[] = [];
  const versionOf = (run: RunVersion) => run.toolVersion ?? "a version not recorded";
  if (instance !== null && runs.every((run) => run.toolVersion === instance)) {
    checks.push(ok("run versions", `all ${runs.length === 1 ? "1 run is" : `${runs.length} runs are`} on ${instance}`));
  } else {
    for (const run of runs) checks.push(ok(`run ${run.key}`, `${versionOf(run)} (instance ${instance ?? "unknown"})`));
  }
  return checks;
}

function pluginCopyRow(rewritten: readonly RewrittenCopy[]): Check {
  return rewritten.length === 0 ? ok("plugin copy", "no refresh rewrote the folder a live run's session uses")
    : failed("plugin copy", `a refresh rewrote the plugin folder ${rewritten.map(({ key, path }) => `${path} under ${key}`).join(", ")} in place: those sessions now read the new copy`,
      "bump the plugin's version so a refresh lands in a new folder");
}

/** Whether `current` is the folder `copy` started with at another commit: the same install path, a new commit, both known. */
const isRewrittenInPlace = (copy: PluginCopy, current: PluginCopy | undefined): boolean => {
  if (current === undefined || copy.commit === null || current.commit === null) return false;
  return current.commit !== copy.commit;
};

/**
 * The runs whose plugin folder now holds another commit than the one they started with: the same install path, a new commit.
 *
 * @param runs the runs to check, each with the plugin copies it started with
 * @param now the plugin copies as they are now
 */
function rewrittenCopies(runs: readonly RunVersion[], now: readonly PluginCopy[]): RewrittenCopy[] {
  return runs.flatMap((run) => run.pluginCopy
    .filter((copy) => isRewrittenInPlace(copy, now.find((entry) => entry.plugin === copy.plugin && entry.path === copy.path)))
    .map((copy) => ({ key: run.key, path: copy.path })));
}

/**
 * A breaking update waiting on live runs (A11-169): said as it is, since a wait is not a failure. A record that cannot be read fails, because the instance starts no run while it stands.
 *
 * @param dependencies the doctor's dependencies: the update drain record it reads
 */
export function drainChecks(dependencies: DoctorDependencies): Check[] {
  const drain = dependencies.drain();
  if (drain.kind === "none") return [];
  if (drain.kind === "unreadable") return [withRepair(failed("update drain", drain.why, "run `atomaut update`, which writes or removes it: the instance starts no run while it stands"), updateRepair(dependencies))];
  const { target, since, deadline, forcedAt } = drain.record;
  return [ok("update drain", forcedAt === undefined ? `draining to ${target} since ${since}: no new run starts, the live runs finish, and any still live at ${deadline} are stopped and re-queued`
    : `draining to ${target} since ${since}: the live runs were stopped and re-queued at ${forcedAt}, and the update applies next`)];
}

/** The hour beyond `tickets.updateMaxDeferHours` a breaking update has to apply in before `doctor` calls the install late (A11-90, A11-169). */
const UPDATE_GRACE_HOURS = 1;

/**
 * How far behind the newest release the install is, and since when (A11-90). An update applies within minutes (A11-169), so it fails once the install has been behind past `updateMaxDeferHours` plus an
 * hour of grace while no breaking update is draining: the ten-minute update should have moved it by then. The status file is what the update last saw, and the local tags count the releases between.
 * The newest release may not be among the tags this install holds yet, so it is counted in either way.
 * A last check older than an hour does not say what is newest (HEY-280), so it fails too, unless updates are off on purpose.
 *
 * @param maxDeferHours the hours a breaking update may wait, from `tickets.updateMaxDeferHours`
 * @param dependencies the doctor's dependencies: the update status, the release tags, the drain and the clock
 */
export function updateLagCheck(maxDeferHours: number, dependencies: DoctorDependencies): Check {
  const name = "update lag";
  const file = dependencies.updateStatus();
  if (file.kind === "absent") return ok(name, "no update has checked this install yet, so how far behind the latest release it is not known");
  if (file.kind === "unreadable") return withRepair(failed(name, `the update status file cannot be read: ${file.why}`, "run `atomaut update`, which writes the file again, or check its permissions"), updateRepair(dependencies));
  const status = file.status;
  if (isOldCheck(lastCheckOf(file), dependencies.now())) return oldCheckRow(name, status, dependencies);
  if (status.channel === "main") return ok(name, `follows main at ${status.installed}, which has no release to lag behind`);
  return releaseLagRow(name, status, { maxDeferHours, dependencies });
}

function releaseLagRow(name: string, status: UpdateStatus, lag: ReleaseLag): Check {
  const { dependencies } = lag;
  const { installed, latest } = status;
  if (!isReleaseTag(installed)) {
    return withRepair(failed(name, `installed at ${installed}, which is not a release`, "run `atomaut update` to move it to the newest release"), updateRepair(dependencies));
  }
  if (!isReleaseTag(latest)) return withRepair(failed(name, `latest is ${latest}, which is not a release`, "run `atomaut update` to check for the newest release again"), updateRepair(dependencies));
  if (compareReleaseTags(latest, installed) <= 0) return ok(name, `installed ${installed}, which is the latest release`);
  return behindRow(name, status, lag);
}

function behindRow(name: string, status: UpdateStatus, { maxDeferHours, dependencies }: ReleaseLag): Check {
  const { installed, latest } = status;
  const releases = new Set([...dependencies.releaseTags(), latest]);
  const behind = [...releases].filter((tag) => compareReleaseTags(tag, installed) > 0 && compareReleaseTags(tag, latest) <= 0).length;
  const detail = `installed ${installed}, latest ${latest}: ${behind} ${behind === 1 ? "release" : "releases"} behind, since ${status.latestSince}`;
  const drain = dependencies.drain();
  if (drain.kind === "draining") return ok(name, `${detail}; draining: a breaking update waits on live runs until ${drain.record.deadline}`);
  const limit = (maxDeferHours + UPDATE_GRACE_HOURS) * HOUR_MS;
  return dependencies.now() - Date.parse(status.latestSince) > limit
    ? withRepair(failed(name, `${detail}; the update that runs every ten minutes should have moved it by now`, "run `atomaut update`, then check `atomaut status auto-update`"), updateRepair(dependencies))
    : ok(name, detail);
}

/**
 * The row of an install whose last check is too old to say what is newest (HEY-280).
 * @param name the row's name
 * @param status what the last check saw
 * @param dependencies the machine
 */
function oldCheckRow(name: string, status: UpdateStatus, dependencies: DoctorDependencies): Check {
  const seen = `installed ${status.installed} at the last check, ${checkedWords(status.checkedAt, dependencies.now())}, which saw ${status.latest} as the latest`;
  if (dependencies.updatesOff()) return ok(name, `updates are off on purpose; ${seen}`);
  const detail = `${seen}; whether a newer release is out is not known, and the update should check every ten minutes`;
  return withRepair(failed(name, detail, "run `atomaut update`, then check `atomaut status auto-update`"), updateRepair(dependencies));
}
