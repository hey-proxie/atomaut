/**
 * The remedy line `host:check` prints after its findings, and the warnings for the findings that remedy line does not fix.
 */
import type { Finding } from "./index.types.ts";

/**
 * THE REMEDY IS SHARED, AND THAT IS THE TRAP (#1974).
 *
 * Every finding here names one command, which is what makes the report actionable -- and it means a
 * session clearing two harmless ORPHANED units runs the same `host:install` that reverts an identity on
 * a third. The trap is not that the remedy is wrong for the orphans; it is right for them. It is that
 * nothing in between says the command is no longer safe to run blind.
 *
 * So the warning goes on the REMEDY LINE, not only on the finding, because the reader who gets hurt is
 * the one who scrolled past the finding that was not theirs.
 *
 * WHICH IS WHY #2013's THIRD STATE NEEDED A THIRD PARAGRAPH RATHER THAN A SEAT ON `removesUnit`. Both
 * flags mean "this command would delete a unit", and a unit shipped on an unmerged ref genuinely would
 * be deleted -- but the SENTENCE `removesUnit` prints is *"this repository has no record of ever shipping
 * it"*, which is the exact overstatement the row is about, printed in the one place the careless reader
 * does read. Sharing the flag would have moved the wrong claim rather than fixed it.
 * An unreadable directory's contents are unknown, so no install is named as the fix: `host:install` acts on exactly those contents.
 * @param drift the findings the report prints
 */
export function remedy(drift: Finding[]): string {
  const unreadable = drift.filter((d) => d.unitsUnreadable);
  if (unreadable.length > 0) {
    return `${uncovered(drift)}  No remedy is named: ${unreadable.map((d) => d.unit).join(", ")} cannot be read, so `
      + "`host:install` cannot be judged safe. Make it readable, then run `pnpm run host:check` again.\n";
  }
  const line = `${uncovered(drift)}  Remedy for all of them: pnpm run host:install\n`;
  return isWarningNeeded(drift) ? changedRemedy(drift, line) : line;
}

function isWarningNeeded(drift: Finding[]): boolean {
  const reverts = drift.filter((d) => d.revertsIdentity);
  const removes = drift.filter((d) => d.removesUnit);
  const pending = drift.filter((d) => d.shippedOnRef);
  const emptied = drift.filter((d) => d.noProjectUnits);
  return reverts.length > 0 || removes.length > 0 || pending.length > 0 || emptied.length > 0;
}

function changedRemedy(drift: Finding[], line: string): string {
  return "  !! DO NOT RUN THE REMEDY YET -- it would change this host in a way nothing here would\n"
    + "     report afterwards.\n"
    + revertWarnings(drift.filter((d) => d.revertsIdentity))
    + emptiedWarning(drift.filter((d) => d.noProjectUnits))
    + removeWarnings(drift.filter((d) => d.removesUnit))
    + pendingWarnings(drift.filter((d) => d.shippedOnRef))
    + "     Once the lines above are settled this command is safe and fixes everything above.\n"
    + line;
}

function revertWarnings(reverts: Finding[]): string {
  return reverts.map((d) => `     ${d.unit} is installed with a \`GH_CONFIG_DIR\` the repository does not `
    + "ship,\n     and `host:install` copies the repository over the host. Land that line in\n"
    + "     packages/agent-org/host/ first.\n").join("");
}

function emptiedWarning(emptied: Finding[]): string {
  return emptied.length === 0 ? "" : "     the project's units directory holds none of its units, so `host:install` would\n"
    + "     REMOVE every installed unit it does not ship (each listed as ORPHAN). Settle which\n"
    + "     checkout this host serves (ATOMAUT_HOST) first.\n";
}

function removeWarnings(removes: Finding[]): string {
  return removes.map((d) => `     ${d.unit} would be DELETED, and this repository has no record of ever\n`
    + "     shipping it -- so nothing here knows what stops when it goes. Read it and its journal\n"
    + "     first, then ship it under packages/agent-org/host/ or confirm it is dead.\n").join("");
}

function pendingWarnings(pending: Finding[]): string {
  return pending.map((d) => `     ${d.unit} would be DELETED, and commit ${d.shippedOnRef} ships it on a ref\n`
    + "     this checkout has not merged -- so the remedy would undo work that is already done.\n"
    + "     Merge that ref first; this command is then the right one.\n").join("");
}

/**
 * THE FINDINGS THE SHARED REMEDY DOES NOT FIX, said BEFORE the line that offers it (#1998).
 *
 * Every other finding here ends at `pnpm run host:install`, which is what makes the report actionable --
 * and a reader who has been told that four times will read it the fifth time too. A superseded script
 * survives the remedy untouched, so the report has to say so in the same place the remedy is offered
 * rather than only in a `detail` line the reader already scrolled past.
 * A missing program's unit is the one the remedy looks like it fixes: re-running `host:install` on an identical unit changes nothing, and the reader is left believing it did.
 * Only a current copy is reported that way: a stale one is overwritten by the remedy, so saying it is not fixed would talk the reader out of the command that might fix it.
 * `host:install` owns three files on this host and none of them is the global gitconfig, so a diverged credential helper survives the remedy.
 * `host:install` writes units and the identity files and installs no program.
 * A seat is started by the work tick, not by a unit file, so `host:install` has nothing to copy for it.
 * @param drift the findings the remedy does not fix are picked from
 */
function uncovered(drift: Finding[]): string {
  return runnerVersionNotes(drift)
    + supersededScriptNotes(drift)
    + manualFixNotes(drift)
    + seatAbsentNotes(drift)
    + hostProgramNotes(drift)
    + missingProgramNotes(drift)
    + idleProgramNotes(drift);
}

function runnerVersionNotes(drift: Finding[]): string {
  return drift.filter((finding) => finding.runnerVersions)
    .map((finding) => `  !! ${finding.unit} is NOT fixed by the remedy below -- it reports which \`atomaut\` release each runner runs, and\n`
      + "     `host:install` moves none of them. The finding names the runners and what moves each kind.\n").join("");
}

function supersededScriptNotes(drift: Finding[]): string {
  return drift.filter((finding) => finding.supersededScript)
    .map((finding) => `  !! ${finding.supersededScript} is NOT fixed by the remedy below. This repository owns the\n`
      + "     a11ign-* units in ~/.config/systemd/user and nothing in ~/.local/bin, which also holds\n"
      + "     `gh`, `gh-real` and `herdr` -- so read it against packages/agent-org/host/ and `rm` it\n"
      + "     by hand.\n").join("");
}

function manualFixNotes(drift: Finding[]): string {
  return drift.filter((finding) => finding.manualFix)
    .map((finding) => `  !! ${finding.unit} is NOT fixed by the remedy below -- it is a person's dotfile and\n`
      + "     `host:install` writes no line of it. Change it by hand, as the finding says.\n").join("");
}

function seatAbsentNotes(drift: Finding[]): string {
  return drift.filter((finding) => finding.seatAbsent)
    .map((finding) => `  !! ${finding.unit} is NOT fixed by the remedy below -- it is a process, and \`host:install\` starts none.\n`
      + "     The work tick starts it; read that tick's `SEAT NOT STARTED` line if it stays absent.\n").join("");
}

function hostProgramNotes(drift: Finding[]): string {
  return drift.filter((finding) => finding.hostProgram)
    .map((finding) => `  !! ${finding.unit} is NOT fixed by the remedy below -- it is a program the host must have, and\n`
      + "     `host:install` installs none. Install it as the finding says.\n").join("");
}

function missingProgramNotes(drift: Finding[]): string {
  return drift.filter((finding) => finding.missingProgram && finding.installedCopy === "current")
    .map((finding) => `  !! ${finding.unit} is NOT fixed by the remedy below either -- it is already identical to\n`
      + `     the repository. The file it starts, ${finding.missingProgram}, is what is missing, and\n`
      + "     re-installing an already-correct unit will not create it. Update the checkout its\n"
      + "     `WorkingDirectory=` names, or fix the path in the unit and ship that.\n").join("");
}

function idleProgramNotes(drift: Finding[]): string {
  return drift.filter((finding) => finding.idleProgram && finding.installedCopy !== "stale")
    .map((finding) => `  !! ${finding.unit} is NOT fixed by the remedy below -- no newer copy of it is shipped. The file it\n`
      + `     starts, ${finding.idleProgram}, does nothing when started. Correct the path in the unit.\n`).join("");
}
