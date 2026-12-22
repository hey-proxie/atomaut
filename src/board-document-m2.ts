/**
 * Split out of `src/board-document.ts` so every part stays within 500 lines (max-lines burndown, module 30 declarations).,Moved: BODY_WORD_CAP, CHROME_CANDIDATES, CHROME_ENV_VAR, CHROME_PATH_NAMES, LATE_EDITION_CUTOFF, LATE_EDITION_EARLIEST, MAX_CLAIM_PREVIEW, MONTHS, RISKS, SUMMARY_FRESH_MINUTES, bodyOnly, dateLabel, decisionsSection, demonstrableSection, gateHeadline, inBody, lateEditionRefusal, londonNowHHMM, longDate, minutesOfDay, previewSummary, publishDiscussion, releaseDateSection, requireLateEditionPermitted, requirePublishedSummary, requireSummaryIsFresh, requireWithinWordCap, sourceTable, trackStatus, wordCount. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { statedWritingTime } from "./board-summary-check.ts";
import { MILESTONE, HOURS_MS, realPageCaptureAge, worstVerdict } from "./board-data.ts";
import { foundByChairmanLine } from "./found-by-chairman.ts";
import { editionDay, publishEdition, todaysEditionExists } from "./board-discussion.ts";
import {
  DECISIONS, SUMMARY_WORDS, gateSource, numberWord, reconciliation, summaryFor,
} from "./board-document-m1.ts";

// #589: the backstop window. The 07:25 write plus the 08:00 render is what delivers the board's
// thirty minutes; this catches a stale paragraph reaching them, so it is deliberately wider.
const SUMMARY_FRESH_MINUTES = 60;

// TWO PAGES OF BODY, and the number is MEASURED rather than chosen.
//
// Edition 2 ran to 1,864 words across four pages of body and the chairman called it too long for a daily.
// The cap below is the two-page capacity of the page style set in this file, established by rendering:
// at 910 words the appendix begins on page 3, so sections one to five occupy pages 1 and 2 alongside the
// summary. 925 leaves a little room and is not a round number for the sake of one.
//
// IF THE PAGE CSS CHANGES, RE-MEASURE THIS. A cap carried over from a different typeface or margin is a
// number that no longer describes what it claims to.
export const BODY_WORD_CAP = 925;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September",
  "October", "November", "December"];

/** The live risks, as a LIST so the sentence above the table can count them.
 *
 * The heading read "Four risks are live" above a table of three. A sentence adjacent to a table is a
 * claim about that table, and the only honest source for it is the table.
 */
export const RISKS = [
    "| **We may abandon the change to the trained component rather than adjust it.** | Its abandonment conditions were written in advance so the decision could not be softened, and the assumption it rests on is being measured properly for the first time now. |",
    "| **One item still has no known size.** | We published a fix today, found by measurement that it was "
    + "wrong, and replaced it with a theory nobody has tested. The process working — and the week we "
    + "allowed now rests on less. |",
    "| **Everything runs on one machine.** | The capture machines' credentials live on one computer. "
    + "The list of open work moved off it today; the credentials have not. |",
];

export const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;

/** "2026-09-06", or the honest word for a missing one — never a guess.
 */
export const dateLabel = (at: string | null | undefined) => {
  const parsed = at ? Date.parse(at) : NaN;
  return Number.isNaN(parsed) ? "unknown date" : (at as string).slice(0, 10);
};

export const MAX_CLAIM_PREVIEW = 70;

// #607: A LATE MORNING PRODUCED NO DOCUMENT RATHER THAN A LATE ONE, and neither guard was wrong.
//
// The 9 September edition posted its comment at 07:11:53Z and refused the PDF: two capability claims were
// past the freshness bar. Both authors re-affirmed inside the window -- 07:32:17Z and 07:34:13Z -- and the
// merge carrying them did not land before the render window closed at 07:59:59Z. `republish` could not
// rescue it either: by #507's own design it is permitted ONLY when today's release already exists, because
// a republish must be able to replace a document the board HAS and must never create one they should not
// have yet. No release existed, because RENDERING is the step that creates it.
//
// **Two guards, each correct alone, composing into a state with no exit.** A day three minutes late
// produced nothing.
//
// THE FAILURE MODE OF A LATE PATH IS THAT IT BECOMES THE NORMAL ONE. A document that is always late and
// always says so is worse than the refusal it replaces, because the header stops being read. So the four
// conditions are not ceremony: the noon cut-off stops it being an evening document, and "no edition yet"
// keeps it disjoint from `republish` -- one creates, the other replaces, and neither can do the other's
// job.
export const LATE_EDITION_EARLIEST = 7 * 60 + 30;

export const LATE_EDITION_CUTOFF = 12 * 60;

/** The env var override, checked first so a runner with Chrome somewhere unusual never has to touch code. */
export const CHROME_ENV_VAR = "BOARD_DOCUMENT_CHROME";

/** Every location this has actually needed to check, existsSync'd rather than executed. */
export const CHROME_CANDIDATES = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",   // a developer's Mac
  "/usr/bin/google-chrome-stable",                                   // GitHub's ubuntu-latest runner image
  "/usr/bin/google-chrome",
  "/usr/bin/chromium-browser",                                       // Ubuntu's own chromium package name
  "/usr/bin/chromium",
];

/** Names to fall back to on PATH, in case a package manager put Chrome somewhere none of the above see. */
export const CHROME_PATH_NAMES = ["google-chrome-stable", "google-chrome", "chromium-browser", "chromium"];

/**
 * The edition's summary for a publish: it must exist, be within the word cap, and have been written recently.
 */
export function requirePublishedSummary() {
  // The edition's day in LONDON (#1302), the same day the summary check warns about and the Discussion is
  // titled by -- a UTC slice here asked for yesterday's summary between 00:00 and 01:00 London in summer.
  const today = editionDay();
  const summary = summaryFor(today);
  if (!summary) {
    console.error(`REFUSING to render: no executive summary for ${today}.\n\n`
      + `Write at most ${SUMMARY_WORDS} words in docs/board/summaries/${today}.md, answering three `
      + "things: are we on the date, what changed since yesterday, what must the board decide today.\n"
      + "It is written by hand, per edition, and is NOT assembled from the sections below it -- a "
      + "machine-written summary is the thing the chairman's rules forbid.\n"
      + "Nothing was written. A missing summary is a missing edition.");
    process.exit(5);
  }
  requireWithinWordCap(summary, today);
  requireSummaryIsFresh(summary, today);
  return summary;
}

/**
 * THE STATED WRITING TIME MUST BE TRUE AT THE MOMENT OF THE RENDER, and this is the only place that can
 * say so -- #589.
 *
 * It lived in `board-style.test.ts` until 2026-09-09, where it compared the summary's stated time against
 * the clock at TEST time. A unit suite runs on every pull request at every hour, so from 60 minutes after
 * the summary was written the whole queue failed on a document that was correct: measured this morning,
 * every open PR red at 09:05 London against a summary written at 08:05 and never touched by any of them.
 * The assertion was right and the place was wrong. Here, "now" IS the render, which is the only moment
 * the freshness of a board paragraph means anything.
 *
 * The board asked for thirty minutes -- "it should be as fresh as possible as a lot happens over night".
 * The SCHEDULE delivers that (the summary is written at 07:25 and the edition renders at 08:00); this is
 * the backstop that catches a stale one reaching the board, so it is the wider sixty.
 *
 * @param summary @param {string} today @param {Date} [now]
 */
export function requireSummaryIsFresh(summary: { text: string; } | null | undefined, today: string, now: Date = new Date()) {
  if (!summary) return;
  const londonNow = new Intl.DateTimeFormat("en-GB",
    { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hour12: false }).format(now);
  const stated = statedWritingTime(summary.text, now);
  if (!stated) {
    console.error(`REFUSING to render: the summary for ${today} does not say when it was written.\n`
      + 'Open it with "Written at HH:MM on D Month" -- a document the board reads at 08:00 must say how '
      + "old its one hand-written paragraph is, and a stated time nothing checks is decoration.");
    process.exit(5);
  }
  if (stated.driftMinutes > SUMMARY_FRESH_MINUTES) {
    console.error(`REFUSING to render: the summary for ${today} says it was written at ${stated.stated} `
      + `and London now reads ${londonNow} -- ${stated.driftMinutes} minutes later, past the `
      + `${SUMMARY_FRESH_MINUTES}-minute window.\n`
      + "Rewrite it from the state at this moment. Do NOT adjust the time it claims: the claim is the "
      + "thing being checked, and editing it to pass is how a freshness rule becomes a formality.");
    process.exit(5);
  }
}

/**
 * The edition's summary for a render that publishes nothing: it may be absent, and when it is present it is held to the word cap.
 */
export function previewSummary() {
  // The edition's day in LONDON (#1302), the same day the summary check warns about and the Discussion is
  // titled by -- a UTC slice here asked for yesterday's summary between 00:00 and 01:00 London in summer.
  const today = editionDay();
  const summary = summaryFor(today);
  requireWithinWordCap(summary, today);
  return summary;
}

/** REFUSES a summary over the word cap, when there is one. */
function requireWithinWordCap(summary: { words: number; } | null, today: string) {
  if (summary && summary.words > SUMMARY_WORDS) {
    console.error(`REFUSING to render: the summary for ${today} is ${summary.words} words, over the `
      + `${SUMMARY_WORDS}-word cap. Cut it; that cap is what makes it a summary.`);
    process.exit(5);
  }
}

/**
 * Sections one to five only: not the title, not the summary, not the appendix.
 *
 * EXPORTED, not restated — issue #88. `board-style.test.ts` had its own copy of exactly this slice, which
 * is how the body-cap check could exist as a TEST but not as a REFUSAL: the generator itself had no way to
 * ask "is my own output too long" without duplicating the boundary logic a second time. One copy now feeds
 * both the test and `requireBodyWithinCap` below.
 */
export function bodyOnly(md: string) {
  const start = md.indexOf("\n## ", md.indexOf("## Executive summary") + 1);
  const from = start === -1 ? md.indexOf("\n## ") : start;
  const to = md.indexOf("## Appendix");
  return md.slice(from === -1 ? 0 : from, to === -1 ? undefined : to);
}

export function releaseDateSection(factSet: any) {
  const { word, days, unbounded } = trackStatus(factSet.release, factSet.open);
  const due = factSet.release?.due_on ? longDate(factSet.release.due_on) : "no date";
  const count = factSet.release?.open_issues ?? 0;
  return [
    `## The first public release is dated ${due} and ${word}.`,
    "",
    `${count} pieces of work must finish before we can publish, and ${days} days remain. `
    + `${(unbounded ?? 0) > 0
      ? "One has no known size."
      : "Every one has a next step whose size we know."}`,
    "",
    "1. We set the date by adding up the remaining work, and every change to it is recorded — a slip "
    + "cannot arrive as a bare new date.",
    "2. **This carries most of the weight:** the date assumes the one item of unknown size finishes "
    + "inside the week we allowed, and today's measurement left that week resting on less.",
    "3. It is not padded against the risk most likely to move it, stated below.",
  ].join("\n");
}

/** ON TRACK / AT RISK / SLIPPED, from stated criteria rather than from a feeling.
 *
 * The rule is printed with the verdict every time. A status word whose derivation is not on the page is
 * an opinion wearing a measurement's clothes, which is the exact defect this reporting was built after.
 */
/** @param release @param {any[]} open */
function trackStatus(release: any, open: any[]) {
  if (!release?.due_on) return { word: "has no date", why: "no date has been set." };
  const unbounded = open.filter((i: any) => i.milestone?.title === MILESTONE
    && /INCONCLUSIVE|hypothesis|unbounded|not yet known/i.test(i.title));
  const days = Math.ceil((Date.parse(release.due_on) - Date.now()) / (24 * HOURS_MS));
  if (days < 0) return { word: "has slipped", why: "the date has passed and work remains open." };
  if (unbounded.length > 0) {
    return { word: "is at risk", days, unbounded: unbounded.length };
  }
  return { word: "is on track", days, unbounded: 0 };
}

export function demonstrableSection(factSet: any) {
  // THE COUNT COMES FROM THE LIST, and this line is why the rule exists. It read "four" as a literal
  // while the section rendered THREE bullets, and it went to the board that way on 2026-09-07 -- read
  // by five people including the one who wrote it, caught by nobody, because a numeral in prose looks
  // like a fact rather than a claim. Every other count in this file was already derived; this was the
  // one that was typed. See issue #284.
  // THE COUNT MATCHES THE BULLETS, which is the whole of #284's rule and the reason `inBody` filters here
  // rather than only at the loop below. `ceo`'s first wording had the bullets filter and the count not,
  // which would have printed "We made five things demonstrable today" above three bullets -- #284's exact
  // defect, reintroduced by the fix for a different one. Corrected in the ruling the same hour.
  const shown = inBody(factSet.achievements);
  const count = shown.length;
  const lines = [`## We made ${numberWord(count).toLowerCase()} thing${count === 1 ? "" : "s"} demonstrable today `
    + `that ${count === 1 ? "was" : "were"} previously only claimed.`];
  lines.push("");
  if (count === 0) {
    lines.push("Nothing was recorded for this period. That is a statement about our record-keeping and not "
      + "necessarily about the work: this section is written by hand, because no automated source can "
      + "tell you what the product can now do that it could not before. An empty section means nobody "
      + "wrote one.");
    return lines.join("\n");
  }
  lines.push("These are capabilities rather than activity, and the evidence for each is in the "
    + "appendix.");
  lines.push("");
  for (const a of shown) lines.push(`- **${a.boardClaim ?? a.claim}**`);
  lines.push("");

  return lines.join("\n");
}

/**
 * THE THREE-EDITION RULE, #756-adjacent, `ceo` 2026-09-09: an achievement stays in the BODY for at most
 * three editions, then lives in the record and the appendix. It exists so the two-page cap is met by a
 * rule rather than by a hand decision each time the body fills -- and a decision taken by hand each week
 * is one that will be taken badly on the week nobody has time.
 *
 * `inBody: false` is what carries it. It is a FIELD ON THE RECORD rather than a date computed here,
 * because "three editions" is a judgement about what the board has already read, and the record is where
 * the rest of this document's judgements already live (`order`, `boardClaim`, `affirmed`).
 *
 * ABSENT MEANS IN THE BODY. A record written before this rule existed, or by anyone who has not read it,
 * renders exactly as it did -- so the rule can never silently empty section 3 by being forgotten. Only an
 * explicit `inBody: false` retires one.
 */
export function inBody(achievements: any[]) {
  return achievements.filter((a: any) => a.inBody !== false);
}

export function decisionsSection(factSet: any) {
  const blockers = factSet.open.filter((i: any) => i.milestone?.title === MILESTONE);
  return [
    `## The board is asked for ${numberWord(DECISIONS.length).toLowerCase()} decisions, and `
    + `${numberWord(DECISIONS.filter((x) => x.costsNothing).length).toLowerCase()} of them cost nothing `
    + "to make.",
    "",
    `None of the ${blockers.length} pieces of work between today and publication needs a board `
    + `decision. These ${numberWord(DECISIONS.length).toLowerCase()} do.`,
    "",
    "| decision | if nothing is decided |",
    "|---|---|",
    ...DECISIONS.map((x) => `| **${x.ask}** | ${x.ifNothing} |`),
    "",
    "**One rule we assess can currently be seen only on some pages**, because a page that fails it hides "
    + "its own evidence from the path a user takes. **The check now says \"cannot say\" rather than "
    + "\"nothing found\"**, which is the difference between a gap and a clean bill of health. Widening "
    + "it is tracked work. The appendix says how the failure hid.",
    "",
    // COUNTED FROM THE ROWS, never typed. This read "Four risks are live" above a table of three: a
    // sentence adjacent to a table is a claim ABOUT that table, and the only honest source for it is
    // the table.
    `### ${RISKS.length === 1 ? "One risk is" : `${numberWord(RISKS.length)} risks are`} live, and only the first could move the date.`,
    "",
    "| risk | state |",
    "|---|---|",
    ...RISKS,
  ].join("\n");
}

/** The source table: every figure the body states, with where it came from.
 */
export function sourceTable(factSet: any) {
  const rows: string[] = [];
  /** @param what @param {string} value @param {string} source */
  const push = (what: string, value: string, source: string) => rows.push(`| ${what} | ${value} | ${source} |`);
  push("First public release, planned date", factSet.release?.due_on ? longDate(factSet.release.due_on) : "no date",
    "the project's issue tracker, on the release milestone; every change of this date is logged against "
    + "it (GitHub milestone `v0.1.0 — first publish`)");
  push("Pieces of work blocking that release",
    String(factSet.open.filter((i: any) => i.milestone?.title === MILESTONE).length),
    "the project's issue tracker (GitHub Issues API)");
  // THE EXCLUSION IS PRINTED, NEVER SILENT. A count that quietly drops rows is worse than one that
  // counts the wrong thing, because a reader cannot tell. `meta` rows are containers rather than work --
  // the daily report's own issue is one, and it will never close.
  // AND THE TWO COUNTS RECONCILE ON THE PAGE. The row above counts only what is on the release milestone
  // and this one counts everything, so a reader met two figures with no way to see why they differ. #290
  // is the case: real work, deliberately out of the release, counted here and invisible there. Naming the
  // out-of-release figure beside the total closes the gap by construction rather than by the reader
  // working it out -- the same rule as #284, that a count stated next to another count is a claim about
  // both. An UNCLASSIFIED row is reported rather than absorbed, because tolerating it silently would
  // rebuild the fault inside its own fix.
  push("Open work items in total", String(factSet.open.length),
    "the project's issue tracker, excluding rows marked as containers rather than work — the daily "
    + "report's own issue is one of these, and counting it would inflate this figure for ever. "
    + reconciliation(factSet));
  push("Work items closed in this period", String(factSet.closed.length), "the project's issue tracker");
  push("Saved changes merged in this period", String(factSet.merges.length),
    "the project's own version history, over the stated window — two correct counts over different "
    + `windows read as a disagreement, so the window is named (\`git log main --merges --since=${factSet.since}\`)`);
  push("Unpublished local changes",
    factSet.unpushed === null ? "could not be compared" : `${factSet.unpushed} change(s)`,
    "compared directly against the published copy, checked rather than assumed "
    + "(`git rev-list --count origin/main..main`)");
  push("Changes carrying the wrong author", String(factSet.strays.length),
    `the project's own version history, over the SAME window as the merge count above (since `
    + `${factSet.since}); the cause is diagnosed and the record is kept by decision`);
  // THE CHAIRMAN FINDING A THING IS COUNTED, with the target zero beside it (#4124). The appendix, not the body: sections one to five are capped in words.
  push("Rows the chairman found, last seven UTC days", foundByChairmanLine(factSet.foundByChairman),
    "the project's issue tracker: rows labelled `found-by-chairman`, counted in the week their opening falls in. The label is applied by hand "
    + "from the chairman's own message or answer, so a row whose origin is not shown is not counted; the target is zero");
  const captureAge = factSet.latestGate ? realPageCaptureAge(factSet.latestGate.output) : null;
  // THE VERDICT COMES FIRST, because the board could not previously see one. This row quoted the COMMAND
  // and the capture spread; whether the check PASSED appeared nowhere in the document, while
  // `board-report.ts` printed the gate's whole output into the GitHub edition. Two editions that would
  // have disagreed about whether a check passed, with the silent one being the one the board reads.
  const worst = factSet.latestGate ? worstVerdict(factSet.latestGate.output) : null;
  push("Most recent conformance check result",
    factSet.latestGate
      ? gateHeadline(factSet.latestGate, worst, { fresh: factSet.gateIsFresh })
      : "**not reported**",
    factSet.latestGate
      ? gateSource(factSet.latestGate, captureAge, worst)
      : "no result has been recorded. This report does not run these checks itself: they read a library "
        + "of recordings, and a local copy of that library is only as current as its last synchronisation "
        + "— one measured here was 89 hours old and answered cleanly having examined a library that no "
        + "longer existed");
  push("Machine time consumed by the capture fleet",
    factSet.fleetHours?.status === "not instrumented" ? "**not instrumented**" : String(factSet.fleetHours.total),
    factSet.fleetHours?.status === "not instrumented"
      ? "printed rather than estimated. The report refuses a total that cannot name the finished run it "
        + "came from, so no figure appears until one does"
      : `measured from ${factSet.fleetHours.run}`);
  push("Version one, planned date", "**none — version one is undefined**",
    "the project's planning documents, all checked; a definition is proposed in section 2 for approval "
    + "(`PLAN.md`, `README.md`, `docs/backlog.md`)");

  return rows;
}

/** "20 September 2026" -- a board reads dates, not timestamps. */
export const longDate = (iso: string) => {
  const date = new Date(iso);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
};

/** What the value column says for the most recent check: the verdict, and whether it is explained.
 *
 * A BARE VERDICT HERE IS THE COMPRESSION `orchestrator` WARNED ABOUT, in their words: "please do not let
 * the document compress FAIL and 0 asserted into one word. They are the two halves of the claim and the
 * second is the one that means anything to a reader." A reader scans this column; "FAIL" alone in it says
 * the opposite of what happened when the finding was that nothing was asserted.
 *
 * So a non-passing verdict that HAS an authored explanation says so -- a fact about the entry, not an
 * interpretation of the result -- and one that does NOT stands alone deliberately, because an unexplained
 * failure should look like one.
 * @param gate @param {any} worst @param {boolean} fresh
 */
function gateHeadline(gate: any, worst: any, { fresh }: { fresh: boolean; }) {
  const explained = worst && worst.verdict !== "PASS" && gate.note ? ", explained below" : "";
  const verdict = worst ? `**${worst.verdict}**${explained} — ` : "";
  return `${verdict}${gate.command}${fresh ? "" : " — older than this report's window"}`;
}

/**
 * THE EDITION ITSELF (#1290). A refusal exits 6, a code of its own, so a failed run's status says which step
 * refused before anyone opens the log.
 */
export function publishDiscussion(md: string) {
  try {
    const { url, action } = publishEdition({ day: editionDay(), body: md });
    process.stdout.write(`${url} (${action})\n`);
  } catch (error) {
    console.error(String((error as Error)?.message ?? error));
    process.exit(6);
  }
}

/**
 * THE LATE GATE RUNS BEFORE ANYTHING IS COLLECTED OR RENDERED (#607). Every one of its four conditions is
 * knowable without the document, and a refusal that arrives after a render has spent a minute reading
 * GitHub is a refusal somebody learns to pre-empt by not running it.
 * @returns London's `HH:MM` at this moment, for the header
 */
export function requireLateEditionPermitted(summary: { text: string; } | null | undefined): string {
  const lateAt = londonNowHHMM();
  const refusal = lateEditionRefusal({ summary,
    stated: summary ? (statedWritingTime(summary.text, lateAt)?.stated ?? null) : null,
    editionExists: todaysEditionExists({ day: editionDay() }), londonNow: lateAt });
  if (refusal) {
    console.error(`${refusal}\n\nNothing was written.`);
    process.exit(5);
  }
  return lateAt;
}

/**
 * THE VERDICT, PURE: may a LATE edition render right now? `null` to proceed; a refusal STRING otherwise.
 *
 * THE ORDER OF THE CHECKS IS ASSERTED BY A TEST, because each refusal sends the reader somewhere
 * different and the wrong one sends them to the wrong place. A missing summary reported as "too late"
 * would have somebody widening a time window over a paragraph nobody wrote.
 *
 * @returns
 */
export function lateEditionRefusal({ summary, stated, editionExists, londonNow }: {
        summary: { text: string; } | null | undefined; stated: string | null;
        editionExists: boolean; londonNow: string;
    }): string | null {
  if (!summary) {
    return "REFUSING a late edition: there is no summary for today.\n"
      + "A late edition is a late DOCUMENT, not a document without its one hand-written paragraph. "
      + "Write the summary first; the missing summary is the missing edition.";
  }
  const statedMinutes = minutesOfDay(stated);
  if (statedMinutes === null) {
    return "REFUSING a late edition: the summary does not say when it was written.\n"
      + 'Open it with "Written at HH:MM on D Month". A late edition claims in its own header that it is '
      + "late, and that claim is only checkable against a time the summary states.";
  }
  if (statedMinutes < LATE_EDITION_EARLIEST) {
    return `REFUSING a late edition: the summary says it was written at ${stated}, which is inside the `
      + "normal window.\nThis path exists for a summary written AFTER 07:30 London. A document written on "
      + "time does not need a header saying it is late -- run the ordinary render.";
  }
  if (editionExists) {
    return "REFUSING a late edition: today's edition already exists.\n"
      + "A late edition CREATES today's document; replacing one the board already has is `republish`'s "
      + "job, and the two are deliberately disjoint. Use `republish`.";
  }
  const nowMinutes = minutesOfDay(londonNow);
  if (nowMinutes === null) {
    return `REFUSING a late edition: could not read the London time (${londonNow}).\n`
      + "Refusing rather than guessing: the whole of this path is a claim about what time it is.";
  }
  if (nowMinutes >= LATE_EDITION_CUTOFF) {
    return `REFUSING a late edition: London reads ${londonNow}, past the ${
      String(Math.floor(LATE_EDITION_CUTOFF / 60)).padStart(2, "0")}:00 cut-off.\n`
      + "A morning document must not arrive in the evening. What is late by hours is not a late edition, "
      + "it is tomorrow's problem, and a header nobody believes is worse than an absent document.";
  }
  return null;
}

/**
 * Pure: `"08:05"` -> 485. `null` for anything that is not HH:MM.
 * @param hhmm @returns {number | null}
 */
export function minutesOfDay(hhmm: string | undefined | null): number | null {
  const match = typeof hhmm === "string" ? hhmm.match(/^(\d{2}):(\d{2})$/) : null;
  if (!match) return null;
  const [hours, min] = [Number(match[1]), Number(match[2])];
  return hours < 24 && min < 60 ? hours * 60 + min : null;
}

/** London's wall clock as `HH:MM`, the one string every part of the late path agrees on. */
export function londonNowHHMM() {
  return new Intl.DateTimeFormat("en-GB",
    { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
}
