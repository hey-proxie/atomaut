/**
 * The verdict on the day's summary: what was read locally and on `origin/main`, and what a person is told to do about it.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { ROOT } from "../board-data.ts";
import { summaryOnOriginMain } from "../board-origin-main-reads.ts";
import type { SummaryOnMainInput, SummaryVerdictInput } from "./summary-verdict.types.ts";
import { EXIT } from "./verdict.ts";
import type { Verdict } from "./verdict.types.ts";

const SUMMARY_WORDS = 120;

const wordsIn = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

export function summaryVerdictFor(day: string): Verdict {
  const file = path.join(ROOT, "docs/board/summaries", `${day}.md`);
  const present = existsSync(file) && readFileSync(file, "utf8").trim().length > 0;
  const remote = summaryOnOriginMain(day);
  return summaryVerdict({ day, present, localText: present ? readFileSync(file, "utf8") : "", remote });
}

/**
 * The verdict, pure, so the states can be exercised without a network, a clock or a checkout: everything decided here is a function of what `summaryOnOriginMain` and `main` found.
 * The length is checked here too, not only at render time: the render-time gate reads today's summary, so an over-length one written the evening before sits unnoticed until the morning. It is counted on the remote text, since an unpushed trim changes nothing.
 * Both files can exist and be non-empty, so only a comparison tells a pushed summary from a corrected one that was never pushed.
 * A summary present locally but not on `origin/main` has its own refusal, because the remedy is a push. It has no `--post` branch, since the scheduled runner checks out `main` and cannot reach this state.
 * @param given the edition's date, and what was read locally and on `origin/main`
 * @param given.day the edition's date
 * @param given.present whether the summary exists in the working tree
 * @param given.localText the summary in the working tree
 * @param given.remote the summary as `origin/main` has it
 */
export function summaryVerdict({ day, present, localText, remote }: SummaryVerdictInput): Verdict {
  if (!remote.asked) return unaskedSummaryVerdict(day, remote.why);
  const isOnMain = remote.text !== null && remote.text.trim().length > 0;
  if (isOnMain) return summaryOnMainVerdict({ day, present, localText, remote });
  if (present) return unpushedSummaryVerdict(day, localText);
  return { code: EXIT.ACT_TONIGHT, message: "" };
}

function unaskedSummaryVerdict(day: string, why: string): Verdict {
  return { code: EXIT.CANNOT_ASK,
    message: `CANNOT SAY whether the ${day} edition will render: ${why}.\n`
      + "This is INCONCLUSIVE, not clear. The 08:00 job renders from `origin/main`, so a check that "
      + "could not read origin/main has not checked anything -- and reporting that as fine is how "
      + "'verified' comes to mean 'unexamined'. Re-run with a network, or read it by hand:\n"
      + `  git fetch origin main && git show origin/main:docs/board/summaries/${day}.md` };
}

function summaryOnMainVerdict({ day, present, localText, remote }: SummaryOnMainInput): Verdict {
  const words = wordsIn((remote.text as string));
  if (words > SUMMARY_WORDS) return overlongSummaryVerdict(day, words);
  if (present && localText.trim() !== (remote.text ?? "").trim()) return mismatchedSummaryVerdict(day, localText, words);
  return { code: EXIT.WILL_RENDER,
    message: `summary for ${day} is on origin/main, ${words} words. The 08:00 edition will render.` };
}

function overlongSummaryVerdict(day: string, words: number): Verdict {
  return { code: EXIT.ACT_TONIGHT,
    message: `The summary for ${day} is ${words} words on origin/main, over the ${SUMMARY_WORDS}-word `
      + "cap.\nThe 08:00 edition will REFUSE it. Cut it now, while there is somebody awake to." };
}

function mismatchedSummaryVerdict(day: string, localText: string, words: number): Verdict {
  return { code: EXIT.ACT_TONIGHT,
    message: `The ${day} summary on origin/main is NOT the one in your working tree `
      + `(${wordsIn(localText)} words local, ${words} on origin/main).\n`
      + "The 08:00 edition renders from origin/main, so it will publish the version you can see with:\n"
      + `  git show origin/main:docs/board/summaries/${day}.md\n`
      + "If your edit is the one that should ship, push it. If it is not, this is only a note." };
}

function unpushedSummaryVerdict(day: string, localText: string): Verdict {
  return { code: EXIT.ACT_TONIGHT,
    message: `The ${day} summary exists in your working tree and NOT on origin/main `
      + `(${wordsIn(localText)} words, unpushed).\n`
      + "The 08:00 edition renders from origin/main, so as things stand it will REFUSE and there will "
      + "be no edition. This is the state where somebody must act tonight: push it.\n"
      + "Measured 2026-09-06: a push was refused three times for three unrelated reasons and this check "
      + "went on reporting that the edition would render, because it was reading the local file." };
}
