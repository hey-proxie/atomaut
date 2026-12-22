#!/usr/bin/env node
// @ts-check
// command: render the board's PDF from the same data the daily GitHub report reads
// THE BOARD DOCUMENT — what the board reads. The GitHub edition is the data trail; this is the answer.
//
// It shares `board-data.ts` with the daily GitHub edition rather than re-deriving anything, so the two
// cannot disagree about a merge count or a blocker list. That is not tidiness: the reports exist to stop
// numbers being read from the wrong place, and two generators with two data layers would reproduce that
// failure inside the reporting itself.
//
// THE TONE THIS DOCUMENT IS WRITTEN IN, recorded because it is a decision and not a style: the release
// was due last month and the board is reading every edition as the answer to "when". So section 1 leads,
// and A DATE IS NEVER STATED WITHOUT ITS REASON AND ITS CONFIDENCE. A bare date reads as a promise.
//
//   pnpm run board:document                 markdown to stdout
//   pnpm run board:document --pdf        render a PDF and print its path
//   pnpm run board:document --discussion post today's edition as a Discussion, or update it (#1290)
import { writeFileSync, mkdirSync, mkdtempSync, existsSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
// #589: the stated-writing-time parser, so the RENDER checks freshness where "now" means something.
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { collect, ROOT, HOURS_MS } from "./board-data.ts";
import { toHtml } from "./board-markdown.ts";
import {
  editionDay, editionUrlIfPublished, outsideBoardOn, scheduledRunFindsWorkDone,
} from "./board-discussion.ts";
import { HOME_CHECKOUT } from "./project-config.ts";
import {
  PAGE_CSS, fleetAskSection, outsideUserSection, publishToDraftRelease, refuseIfTheWorldMoved,
  stampedForPublishing, throughputBackground,
} from "./board-document-m1.ts";
import { BODY_WORD_CAP, CHROME_CANDIDATES, CHROME_ENV_VAR, CHROME_PATH_NAMES, MAX_CLAIM_PREVIEW, bodyOnly, dateLabel, decisionsSection, demonstrableSection, inBody, longDate, previewSummary, publishDiscussion, releaseDateSection, requireLateEditionPermitted, requirePublishedSummary, sourceTable, wordCount } from "./board-document-m2.ts";
export { BODY_WORD_CAP, LATE_EDITION_CUTOFF, LATE_EDITION_EARLIEST, RISKS, bodyOnly, lateEditionRefusal, londonNowHHMM, minutesOfDay, requireSummaryIsFresh } from "./board-document-m2.ts";
export { DECISIONS, STAGES, numberWord, summaryFor } from "./board-document-m1.ts";

// Module scope, not inside main(): `fleetAskSection` reads it, and `document()` is exported for the renderer
// test, which builds a real document without ever calling main().

/** A claim, shortened for a refusal message that has to stay scannable, not published.
 */
const preview = (text: string) =>
  text.length > MAX_CLAIM_PREVIEW ? `${text.slice(0, MAX_CLAIM_PREVIEW - 1)}…` : text;

// NOTHING RUNS ON IMPORT -- see the note in `board-report.ts`. `document()` stays exported above
// so the renderer test can build a real document without rendering a PDF or touching GitHub.
/** THE SUMMARY GATES THE EDITION, and a missing one is a MISSING EDITION rather than a summary-less
 * document. A summary assembled from the sections below it is precisely what the chairman's third rule
 * forbids, so there is no fallback to generate one -- the only way to publish is for a person to have
 * written it. Returns the summary, or exits.
 */

function main() {
  refuseUnknownFlags(["--pdf", "--since", "--out", "--allow-dirty-read-set", "--release",
    "--late-edition", "--discussion"], { entry: import.meta.url, command: "pnpm run board:document" });

  const argv = process.argv.slice(2);
  const flagOf: (n: string) => string | undefined = (n): string | undefined => argv.find((a) => a.startsWith(`${n}=`))?.split("=").slice(1).join("=");

  const late = argv.includes("--late-edition");
  const discussion = argv.includes("--discussion");
  // THE SECOND ACTOR DOES NOTHING (agent-org#1574, behind `outside.board`): the edition is updated in place, so a second scheduled run would rewrite the document the first published.
  const published = discussion && scheduledRunFindsWorkDone({ on: outsideBoardOn() }) ? editionUrlIfPublished({ day: editionDay() }) : null;
  if (published) {
    process.stdout.write(`${published} (outside.board: already published; nothing written)\n`);
    return;
  }
  const wantsPublishedSummary = argv.includes("--pdf") || argv.includes("--release") || discussion || late;
  const summary = wantsPublishedSummary ? requirePublishedSummary() : previewSummary();
  const lateAt = late ? requireLateEditionPermitted(summary) : undefined;
  const factSet = collect(flagOf("--since") ?? new Date(Date.now() - 24 * HOURS_MS).toISOString());
  // THE WORLD-MOVED CHECK RUNS FIRST, before the markdown is built: a stale claim should not be
  // rendered at all, and this is the cheaper of the two refusals. The body cap needs `md` and so must
  // follow it.
  refuseIfTheWorldMoved(factSet.achievements);
  const md = document(factSet, summary, { lateAt });
  // UNCONDITIONAL, unlike the summary check above: a body over the cap is wrong in the plain markdown
  // preview too, not only when publishing, and catching it earlier is the whole point of issue #88 (the
  // agent who hit this had already reached the render-a-PDF step before the cap said anything).
  requireBodyWithinCap(factSet, md);

  if (!argv.includes("--pdf") && !discussion) {
    process.stdout.write(md + "\n");
    return;
  }
  const stamped = stampedForPublishing(md, { allowDirty: argv.includes("--allow-dirty-read-set") });
  // THE DISCUSSION IS THE EDITION (#1290) and the PDF an optional copy, so the Discussion goes first: a PDF
  // render failing afterwards cannot cost the board the edition itself.
  if (discussion) publishDiscussion(stamped);
  if (argv.includes("--pdf")) {
    renderPdfEdition(stamped, { outFlag: flagOf("--out"), release: argv.includes("--release") });
  }
}

/** @param factSet @param {string} md */
function requireBodyWithinCap(factSet: any, md: string) {
  const refusal = bodyCapRefusal(factSet, md);
  if (!refusal) return;
  console.error(refusal);
  process.exit(5);
}

/**
 * THE BODY CAP MUST NAME THE TRADE, NOT JUST THE OVERFLOW — issue #88.
 *
 * `board-style.test.ts` already refused a body over `BODY_WORD_CAP`, but only as a TEST someone reads
 * later — `main()` itself never checked, so the first person to actually HIT the cap was an agent at
 * 07:50 with an edition to render, staring at a bare word count. The guard is right; what it left unsaid
 * is what forced the deletion — new evidence displacing old evidence, invisibly, decided by whoever was
 * in the most hurry rather than by anyone weighing which claim had stopped earning its place.
 *
 * So the refusal lists every achievement OLDEST FIRST, by its `at` timestamp, with the word count it
 * costs the body (section 3's bullet only — the evidence itself lives in the appendix and is not part of
 * this cap). Age is a fact read off the record, not a guess made under the same time pressure the
 * original bug was about.
 */
/**
 * The refusal MESSAGE, as a pure function of the data and the rendered document — or `null` when the body
 * fits. Split from `requireBodyWithinCap` below purely so a test can assert on the TEXT without spawning
 * the CLI or trapping `process.exit`.
 */
/** @param factSet @param {string} md */
export function bodyCapRefusal(factSet: any, md: string) {
  const words = wordCount(bodyOnly(md));
  if (words <= BODY_WORD_CAP) return null;
  const over = words - BODY_WORD_CAP;
  const lines = [`board:document REFUSES — the body is ${words} words against a ${BODY_WORD_CAP} cap.`,
    `Retiring or shortening ${over} word(s) worth of content would fit.`];
  if (factSet.achievements.length === 0) {
    lines.push("No achievements are recorded to retire, so the overflow is in the other sections' prose "
      + "— cut repetition or move detail to the appendix.");
  } else {
    lines.push("The achievements, oldest first:");
    const oldestFirst = [...factSet.achievements].sort((a, b) => Date.parse(a.at ?? 0) - Date.parse(b.at ?? 0));
    oldestFirst.forEach((achievement, position) => {
      const text = achievement.boardClaim ?? achievement.claim;
      lines.push(`  [${position}] "${preview(text)}"   written ${dateLabel(achievement.at)}, ${wordCount(text)} words`);
    });
    lines.push("Retire one, or shorten the entry you are adding.");
  }
  return lines.join("\n");
}

/** @param {any} factSet @param {{text: string} | null} [summary] */
/** @param factSet @param {{text: string} | null} [summary] @param {{ lateAt?: string }} [opts] */
export function document(factSet: any, summary?: { text: string; } | null, opts?: { lateAt?: string; }) {
  return [
    `# a11ign — board report, ${longDate(new Date().toISOString())}`,
    "",
    // THE DOCUMENT SAYS OF ITSELF THAT IT IS LATE, in its own header rather than in a covering message.
    // A board member reading the PDF a week later has only the document; a caveat delivered beside it is
    // a caveat that does not travel with the thing it qualifies.
    ...(opts?.lateAt ? [`**LATE EDITION, published ${opts.lateAt}.**`, ""] : []),
    "*a11ign drives a real screen reader through real navigation to assess the accessibility "
    + "failures that automated scanners structurally cannot reach. Nothing is published yet.*",
    "",
    ...(summary ? ["## Executive summary", "", summary.text, ""] : []),
    releaseDateSection(factSet), "", outsideUserSection(), "", demonstrableSection(factSet), "", decisionsSection(factSet), "", fleetAskSection(factSet), "", appendix(factSet),
  ].join("\n");
}

function appendix(factSet: any) {
  const lines = [
    "## Appendix: every figure above, and where it came from.",
    "",
    "**No number in this report is estimated.** Where something is not measured it says so, in those "
    + "words. That discipline exists because this project's own record is a catalogue of correct values "
    + "read from the wrong place, and three of them arrived in a single day: a figure quoted from a summary "
    + "note while the real measurement sat on disk, an example number invented for a test that was then "
    + "copied into documentation, and a proposed fix inferred from an error message without checking "
    + "whether the cause it named existed. All three were caught by asking where a number came from, "
    + "never by asking whether it looked right.",
    "",
    "| | | source |",
    "|---|---|---|",
    ...sourceTable(factSet),
    "",
  ];
  throughputBackground(lines);
  if (factSet.achievements.length > 0) {
    // THE APPENDIX DOES NOT FILTER, and its heading carries the total so the whole number is on the page
    // without spending body words on it. "Lives in the record and the appendix" is what retirement MEANS:
    // a retired achievement is still a thing the product can do, and a reader who wants the full list must
    // not have to ask for it.
    lines.push(`### Evidence for every achievement to date: ${factSet.achievements.length}.`);
    lines.push("");
    lines.push(`The ${inBody(factSet.achievements).length} listed in section 3 are the most recent; the rest were `
      + "carried in earlier editions and are kept here.");
    lines.push("");
    for (const achievement of factSet.achievements) {
      lines.push(`**${achievement.boardClaim ?? achievement.claim}**`);
      lines.push("");
      lines.push(`> ${achievement.evidence}`);
      lines.push("");
    }
  }
  lines.push(`*Generated from the project's issue tracker and version history at `
    + `${new Date().toISOString()}. A daily engineering edition carrying the same figures is published `
    + "alongside this document and shares its data source, so the two cannot disagree.*");
  return lines.join("\n");
}

/**
 * THE PDF, OPTIONAL SINCE #1290: kept for a day a file is wanted, and `--release` still means something only
 * beside it. The scheduled edition renders none and creates no release draft.
 * @param stamped @param {{ outFlag: string | undefined, release: boolean }} opts
 */
function renderPdfEdition(stamped: string, { outFlag, release }: { outFlag: string | undefined; release: boolean; }) {
  // WHERE THE CHAIRMAN LOOKS, which is the only requirement this path has.
  //
  // It was `~/Library/Logs/<project>`, beside the scheduled job's log, on the reasoning that a
  // LaunchAgent's output belongs there on macOS. That reasoning was about the LOG. A board document is
  // not a log -- it is a deliverable a person opens, and a deliverable filed where its reader does not
  // look has not been delivered. So: `~/Documents/<project>-board-reports/`, one file per date. The
  // log stays in `~/Library/Logs/<project>/`, where the original reasoning does still hold.
  //
  // NOT in the repository, and deliberately: `runs/` is shared -- often a symlink to the corpus tree --
  // and a guard is landing that makes every `runs/` writer askable, so a PDF written every morning
  // would be a writer nobody remembered when that guard was designed.
  const outDir = outFlag
    ?? path.join(process.env.HOME ?? ROOT, "Documents", `${path.basename(HOME_CHECKOUT)}-board-reports`);
  mkdirSync(outDir, { recursive: true });
  const stem = `a11ign-board-${editionDay()}`;
  // THE INTERMEDIATE HTML DOES NOT GO WHERE THE CHAIRMAN LOOKS. It is Chrome's input, not a
  // deliverable, and "one file per date" means one file: a folder holding two files per day, one of
  // which opens as unstyled markup, is a folder somebody has to learn to read past.
  const html = path.join(mkdtempSync(path.join(tmpdir(), "board-")), `${stem}.html`);
  const pdf = path.join(outDir, `${stem}.pdf`);
  writeFileSync(html, `<!doctype html><meta charset="utf-8"><title>${stem}</title>`
    + `<style>${PAGE_CSS}</style>${toHtml(stamped)}`);

  renderPdfWithChrome(html, pdf);
  process.stdout.write(`${pdf}\n`);

  if (release) publishToDraftRelease(pdf);
}

/**
 * HEADLESS CHROME, not pandoc or a PDF library. Chrome is already on this machine because the capture
 * fleet needs a Chromium; pandoc is not installed and would make the board's daily document depend on
 * an operator running `brew install`. A dependency the board's report cannot be produced without is a
 * worse risk than a slightly plainer typeface.
 * @param html @param {string} pdf
 */
function renderPdfWithChrome(html: string, pdf: string) {
  let chrome;
  try {
    chrome = resolveChromeBinary();
  } catch (e) {
    console.error(`REFUSING to render: ${(e as { message?: string }).message}`);
    process.exit(2);
  }
  console.error(`Using ${chrome}`);
  execFileSync(chrome, ["--headless", "--disable-gpu", "--no-pdf-header-footer",
    `--print-to-pdf=${pdf}`, `file://${html}`], { stdio: "pipe" });
}

/**
 * Resolve a real, existing Chrome/Chromium executable -- issue #280. This used to be a single hardcoded
 * macOS path (`/Applications/Google Chrome.app/...`), which is exactly the assumption this workflow
 * stopped being able to make the day it moved off a developer's laptop onto `ubuntu-latest`: every run
 * failed `spawnSync ... ENOENT`, a stack trace that names neither the missing browser nor what to do
 * about it -- "a verification that shares a failure mode with the action verifies nothing" applies here
 * to a PRECONDITION rather than a check, but the lesson is the same: name the cause, don't let the
 * OS report it as a generic failure to spawn.
 *
 * Every candidate is checked with `existsSync`, never executed speculatively, so a wrong guess costs one
 * stat call rather than a spawned, possibly-misbehaving process. The `which` fallback only runs if none
 * of the known paths hit, and only against a fixed, hardcoded list of names -- never a name built from
 * input, so there is nothing here for a shell to interpret unsafely.
 */
/**
 * @param [deps]
 *   Injectable for the "not found" and "found on PATH" branches, which cannot be exercised
 *   deterministically against this machine's REAL filesystem and PATH -- this Mac has the real Chrome
 *   installed at the real candidate path, so a test asserting "not found" would have to delete it.
 * @param deps.env the env
 * @param deps.exists the function
 * @param deps.which the function
 */
export function resolveChromeBinary(deps: { env?: NodeJS.ProcessEnv; exists?: (p: string) => boolean; which?: (name: string) => string; } = {}) {
  const env = deps.env ?? process.env;
  const exists = deps.exists ?? existsSync;
  const which = deps.which ?? ((name) => spawnSync("which", [name], { encoding: "utf8" }).stdout?.trim() ?? "");

  const override = env[CHROME_ENV_VAR];
  if (override) {
    if (!exists(override)) {
      throw new Error(`${CHROME_ENV_VAR}=${override} does not exist. Unset it to use the built-in search, `
        + "or point it at a real Chrome/Chromium executable.");
    }
    return override;
  }
  for (const candidate of CHROME_CANDIDATES) {
    if (exists(candidate)) return candidate;
  }
  for (const name of CHROME_PATH_NAMES) {
    const found = which(name);
    if (found) return found;
  }
  throw new Error("No Chrome or Chromium found. Checked the usual macOS and Linux install locations, plus "
    + `PATH for ${CHROME_PATH_NAMES.join(", ")}. Install one, or set ${CHROME_ENV_VAR} to its path.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
