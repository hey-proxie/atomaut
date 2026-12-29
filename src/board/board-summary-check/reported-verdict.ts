/**
 * The verdict on the record of reported figures: whether the edition will read what the working tree holds.
 */

import path from "node:path";

import { ROOT } from "../board-data.ts";
import { directoryOnOriginMain } from "../board-origin-main-reads.ts";
import { reportedDifferences } from "./reported-differences.ts";
import { localRecordText, localReportedPaths, remoteRecordText, REPORTED } from "./reported-record.ts";
import type { ReportedRecordInput } from "./reported-verdict.types.ts";
import { EXIT } from "./verdict.ts";
import type { Verdict } from "./verdict.types.ts";

export function reportedRecordVerdict(): Verdict {
  const localDirectory = path.join(ROOT, REPORTED);
  const localPaths = localReportedPaths(localDirectory);
  const remoteDirectory = directoryOnOriginMain(REPORTED);
  return reportedVerdict({
    localText: localRecordText(localDirectory, localPaths),
    remote: { asked: remoteDirectory.asked, why: remoteDirectory.why, text: remoteRecordText(remoteDirectory.files) },
  });
}

/**
 * The record's verdict, pure, so the unpushed state can be reached without arranging an unpushed commit. It reports and does not block a render: an unpushed edit is a normal working state, and what must never happen is believing it is published.
 * A refusal that stops a render belongs in `board:document`, which is the thing that renders.
 * @param given what the record was read as, here and on `origin/main`
 * @param given.localText the record as the working tree has it, or null when absent
 * @param given.remote the record as `origin/main` has it
 */
export function reportedVerdict({ localText, remote }: ReportedRecordInput): Verdict {
  if (!remote.asked) return unaskedRecordVerdict(remote.why);
  if (remote.text === null) return notOnMainRecordVerdict();
  if (localText === null) return missingLocallyRecordVerdict();
  const differences = reportedDifferences(localText, remote.text);
  if (differences.length === 0) {
    return { code: EXIT.WILL_RENDER, message: `recorded figures: ${REPORTED} matches origin/main.` };
  }
  return differencesRecordVerdict(differences);
}

function unaskedRecordVerdict(why: string): Verdict {
  return { code: EXIT.CANNOT_ASK,
    message: `CANNOT SAY whether the recorded figures are published: ${why}.\n`
      + `This is INCONCLUSIVE, not clear -- ${REPORTED} carries every number the document quotes that `
      + "no gate can recompute, and a check that could not read origin/main has not checked any of "
      + "them." };
}

function notOnMainRecordVerdict(): Verdict {
  return { code: EXIT.ACT_TONIGHT,
    message: `${REPORTED} is NOT on origin/main at all, so every figure it carries is unpublished and `
      + "the edition will print `not reported` for each. Push it." };
}

function missingLocallyRecordVerdict(): Verdict {
  return { code: EXIT.ACT_TONIGHT,
    message: `${REPORTED} is on origin/main and absent from your working tree. The edition will render `
      + `from origin/main regardless; if you meant to delete it, that deletion is not pushed.` };
}

function differencesRecordVerdict(differences: string[]): Verdict {
  return { code: EXIT.ACT_TONIGHT,
    message: `${REPORTED} in your working tree is NOT what the 08:00 edition will read:\n`
      + differences.map((d) => `  ${d}`).join("\n")
      + "\nThe edition renders from origin/main. See what will actually publish with:\n"
      + `  git show origin/main:${REPORTED}\n`
      + "If your edit is the one that should ship, push it. If it is not, this is only a note." };
}
