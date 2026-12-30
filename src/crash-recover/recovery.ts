/**
 * The boot-time recovery procedure, run over the ports it is given.
 *
 * THE ORDER IS THE DESIGN: files first, because everything below reads `project.json`; git second; panes third, because a resumed seat reads the files;
 * `reset-failed` fourth, so the tick units failed by the broken files start again; the announcement last, so it lists what was actually repaired.
 */
import { basename } from "node:path";

import type { CrashStep, Detection, PaneNote, Ports, Report } from "../crash-recover.types.ts";
import { attempt, attemptAsync } from "../lib/attempt.ts";
import { detectUncleanBoot, incidentBody, isRepeatCrash } from "./boot-detection.ts";
import { repairGit, restoreTruncated } from "./git-repair.ts";
import { planPaneActions, resumeCommand } from "./pane-plan.ts";

const EMPTY_REPORT = (detection: Detection): Report => ({ detection, restored: [], git: [], resumed: [], closed: [], skipped: [], repeat: false, resetFailed: false });

/**
 * The boot-time procedure. An error in one step is logged and does not stop the next: a half repair that resumes the seats beats a clean abort.
 * @param ports the reads, writes and actions the procedure runs on
 */
export async function recover(ports: Ports): Promise<Report> {
  const report = EMPTY_REPORT(detectBoot(ports));
  if (!report.detection.unclean) { ports.log("clean boot: nothing to repair"); return report; }
  runStep(ports, "restore", () => restoreEveryCheckout(ports, report));
  runStep(ports, "git-repair", () => repairEveryCheckout(ports, report));
  await prepareLaunch(ports);
  runStep(ports, "panes", () => resumePanes(ports, report));
  runStep(ports, "reset-failed", () => (report.resetFailed = isResetFailedUnitsDone(ports)));
  runStep(ports, "crashes", () => (report.repeat = isRepeatFlagged(ports, report.detection)) && wakeRepeatCrash(ports));
  runStep(ports, "announce", () => ports.announce(announcement(report)));
  return report;
}

function detectBoot(ports: Ports): Detection {
  const seen = new Set(ports.readSeen().map(({ id }) => id));
  return detectUncleanBoot({ pstoreIds: ports.pstoreIds(), seen, journalText: ports.journalText() });
}

function runStep(ports: Ports, name: string, run: CrashStep): void {
  const done = attempt(run);
  if (!done.ok) ports.log(`${name} failed: ${String((done.error as Error).message).split("\n", 1)[0]}`);
}

function restoreEveryCheckout(ports: Ports, report: Report): void {
  for (const c of ports.checkouts()) report.restored.push(...restoreTruncated(c, ports.git).map((p) => `${basename(c)}:${p}`));
}

function repairEveryCheckout(ports: Ports, report: Report): void {
  for (const c of ports.checkouts()) report.git.push(repairGit({ checkout: c, git: ports.git, aside: ports.asideDir }));
}

async function prepareLaunch(ports: Ports): Promise<void> {
  const prepared = await attemptAsync(() => ports.prepare());
  if (!prepared.ok) ports.log(`prepare failed: ${String((prepared.error as Error).message).split("\n", 1)[0]}`);
}

function isResetFailedUnitsDone(ports: Ports): boolean {
  ports.resetFailed();
  return true;
}

function wakeRepeatCrash(ports: Ports): void {
  ports.wakeCeo(REPEAT_CRASH_WAKE);
}

export function announcement(report: Report): string {
  const gitMoved = report.git.reduce((n, g) => n + g.moved, 0);
  return [
    `The agents host restarted after an unclean shutdown (${report.detection.reasons.join("; ")}).`,
    `Restored ${report.restored.length} truncated file(s); moved ${gitMoved} empty git file(s) aside${report.git.some((g) => g.fsck === "failed") ? " (fsck FAILED on some)" : ""}.`,
    `Resumed ${report.resumed.length} pane(s), closed ${report.closed.length} reviewer pane(s), could not resume ${report.skipped.length}.`,
    report.repeat ? "This is the second hard crash in seven days." : "",
  ].filter(Boolean).join("\n");
}

function resumePanes(ports: Ports, report: Report): void {
  const actions = planPaneActions({ agents: ports.herdrAgents(), seatProfiles: ports.seatProfiles(), traced: ports.traced() });
  for (const action of actions) {
    try {
      notePaneAction({ action, ports, report });
    } catch (error) {
      report.skipped.push(`${action.name}: ${String((error as Error).message).split("\n", 1)[0]}`);
    }
  }
}

function notePaneAction({ action, ports, report }: PaneNote): void {
  if (action.kind === "skip") report.skipped.push(`${action.name}: ${action.why}`);
  else if (action.kind === "close") { ports.herdr(["pane", "close", action.paneId]); report.closed.push(action.name); }
  else { ports.herdr(["pane", "run", action.paneId, resumeCommand(action, ports.flagsFor(action), ports.hostPath())]); report.resumed.push(action.name); }
}

const REPEAT_CRASH_WAKE = "Two hard crashes of the agents host inside seven days. Treat it as a hardware-health question (memory, disk, PSU) and brief the chairman; the pstore records are listed in the incident rows.";

/** Records the new pstore crashes `detection` found as seen through `ports`, files an incident row for each, and says whether this is a repeat: a second hard crash inside seven days. */
function isRepeatFlagged(ports: Ports, detection: Detection): boolean {
  const now = ports.now();
  const seen = ports.readSeen();
  const added = detection.newPstore.map((id) => ({ id, at: now }));
  ports.writeSeen([...seen, ...added]);
  for (const { id } of added) {
    ports.fileIncident(`Hard crash of the agents host (pstore ${id})`, incidentBody({ id, recordText: ports.readPstore(id) }));
  }
  return isRepeatCrash([...seen, ...added].map(({ at }) => at), now);
}
