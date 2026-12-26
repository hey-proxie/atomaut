#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: render the board's PDF from the same data the daily GitHub report reads
/**
 * Nothing runs on import: see the note in `board-report.ts`.
 */
import { writeFileSync, mkdirSync, mkdtempSync, realpathSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { collect, ROOT, HOURS_MS, issues, achievementsWhoseWorldMoved } from "./board-data.ts";
import { toHtml } from "./board-markdown.ts";
import { editionDay, editionUrlIfPublished, outsideBoardOn, scheduledRunFindsWorkDone } from "./board-discussion.ts";
import type { ChromeDependencies, MessageCarrier, NameLookup, PathCheck, PdfEditionOptions } from "./board-document.types.ts";
import { HOME_CHECKOUT } from "../project/project-config.ts";
import { requirePublishedSummary, previewSummary } from "../board-document/summary-requirements.ts";
import { requireBodyWithinCap } from "../board-document/body-word-cap.ts";
import { requireLateEditionPermitted } from "../board-document/late-edition-gate.ts";
import { document } from "../board-document/edition-document.ts";
import { stampedForPublishing, publishDiscussion, publishToDraftRelease } from "../board-document/edition-publishing.ts";

export { BODY_WORD_CAP, bodyCapRefusal, bodyOnly } from "../board-document/body-word-cap.ts";
export { LATE_EDITION_EARLIEST, LATE_EDITION_CUTOFF, lateEditionRefusal, minutesOfDay, londonNowHHMM } from "../board-document/late-edition-gate.ts";
export { requireSummaryIsFresh, summaryFor } from "../board-document/summary-requirements.ts";
export { DECISIONS, STAGES, RISKS, numberWord } from "../board-document/edition-body-sections.ts";
export { document } from "../board-document/edition-document.ts";


const PAGE_CSS = `
  /* TYPOGRAPHY IS WHERE THE TWO-PAGE BODY IS PAID FOR, not content.
     The body reached 910 words with every repetition removed and all evidence moved to the appendix;
     the next cut would have been a risk or a number, which the chairman's rules forbid. So the page is
     set tighter instead: 14mm margins and 10pt/1.42 rather than 18mm and 10.5pt/1.5. Still comfortably
     readable in print, and it buys roughly a third of a page. */
  @page { size: A4; margin: 14mm 14mm 13mm; }
  body { font: 10pt/1.42 -apple-system, "Helvetica Neue", Arial, sans-serif; color: #16191d; }
  h1 { font-size: 20pt; margin: 0 0 2mm; letter-spacing: -0.01em; }
  h1 + p em, h1 + p { color: #5a6472; font-size: 9.5pt; margin: 0 0 6mm; }
  h2 { font-size: 12.5pt; margin: 6.5mm 0 2mm; padding-top: 2mm; border-top: 1.5px solid #16191d;
       break-after: avoid; }
  h3 { font-size: 10.5pt; margin: 4mm 0 1.5mm; break-after: avoid; }
  p, li { margin: 0 0 2mm; }
  ul, ol { margin: 0 0 3mm; padding-left: 5mm; }
  strong { font-weight: 650; }
  /* LET A LONG TABLE FLOW. break-inside:avoid pushes a table that will not fit ENTIRELY onto the next
     page, which on 8 September left page three as one heading and one paragraph with the appendix table
     stranded overleaf. Rows are individually short, so breaking between them costs a reader nothing and
     keeps the page full. The header repeats across the break.
     NO BACKTICKS IN THIS COMMENT: it lives inside a template literal, and a backtick here ends the
     string. CLAUDE.md records that exact defect twice, ten minutes apart; this is the third. */
  table { border-collapse: collapse; width: 100%; margin: 2mm 0 4mm; font-size: 9pt; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  th { text-align: left; border-bottom: 1.2px solid #16191d; padding: 1.3mm 2mm; vertical-align: top; }
  td { border-bottom: 0.4px solid #ccd2da; padding: 1.3mm 2mm; vertical-align: top; }
  code { font: 9pt/1.4 ui-monospace, "SF Mono", Menlo, monospace; background: #f1f3f6;
         padding: 0.3mm 1mm; border-radius: 2px; }
  pre { background: #f1f3f6; padding: 2.5mm 3mm; border-radius: 3px; overflow-x: auto;
        break-inside: avoid; }
  pre code { background: none; padding: 0; font-size: 8.5pt; }
  blockquote { margin: 0 0 3mm; padding: 0 0 0 4mm; border-left: 2px solid #c3cad4; color: #3d4552;
               font-size: 9.5pt; }
  a { color: #16191d; }
  hr { border: 0; border-top: 0.4px solid #ccd2da; margin: 5mm 0; }
`;

/** The env var override, checked first so a runner with Chrome somewhere unusual never has to touch code. */
const CHROME_ENV_VAR = "BOARD_DOCUMENT_CHROME";

/** Every location this has actually needed to check, existsSync'd rather than executed. */
const CHROME_CANDIDATES = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium-browser",
  "/usr/bin/chromium",
];

/** Names to fall back to on PATH, in case a package manager put Chrome somewhere none of the above see. */
const CHROME_PATH_NAMES = ["google-chrome-stable", "google-chrome", "chromium-browser", "chromium"];

/**
 * It reads the same board-data.ts as the daily GitHub edition, so the two cannot disagree about a merge count or a blocker list.
 * A second scheduled run does nothing, because the edition is updated in place and would rewrite the one the first published.
 * The Discussion is published before the PDF, so a PDF render that fails cannot cost the board the edition.
 */
export function main() {
  refuseUnknownFlags(["--pdf", "--since", "--out", "--allow-dirty-read-set", "--release",
    "--late-edition", "--discussion"], { entry: import.meta.url, command: "pnpm run board:document" });
  const argv = process.argv.slice(2);
  const published = publishedUrlFor(argv);
  if (published) {
    process.stdout.write(`${published} (outside.board: already published; nothing written)\n`);
    return;
  }
  deliverEdition(editionMarkdownFor(argv), argv);
}

/**
 * The Discussion's URL when a scheduled run finds today's edition already there, or null.
 * @param argv the command line's arguments
 */
function publishedUrlFor(argv: string[]) {
  const isDiscussion = argv.includes("--discussion");
  return isDiscussion && scheduledRunFindsWorkDone({ on: outsideBoardOn() }) ? editionUrlIfPublished({ day: editionDay() }) : null;
}

/**
 * The edition's Markdown, after the refusals that must come before anything is collected or rendered.
 * @param argv the command line's arguments
 */
function editionMarkdownFor(argv: string[]) {
  const isLate = argv.includes("--late-edition");
  const isWantsPublishedSummary = argv.includes("--pdf") || argv.includes("--release") || argv.includes("--discussion") || isLate;
  const summary = isWantsPublishedSummary ? requirePublishedSummary() : previewSummary();
  const lateAt = isLate ? requireLateEditionPermitted(summary) : undefined;
  const factSet = collect(flagValueOf(argv, "--since") ?? new Date(Date.now() - 24 * HOURS_MS).toISOString());
  refuseIfTheWorldMoved(factSet.achievements);
  const md = document(factSet, summary, { lateAt });
  requireBodyWithinCap(factSet, md);
  return md;
}

/**
 * The value of a `--name=value` flag, or undefined when it is not on the command line.
 * @param argv the command line's arguments
 * @param name the flag's name, with its leading dashes
 */
function flagValueOf(argv: string[], name: string): string | undefined {
  return argv.find((a) => a.startsWith(`${name}=`))?.split("=").slice(1).join("=");
}

/**
 * Writes the Markdown to the terminal, or stamps it and publishes it and renders the PDF as the flags ask.
 * @param md the edition's Markdown
 * @param argv the command line's arguments
 */
function deliverEdition(md: string, argv: string[]) {
  const isDiscussion = argv.includes("--discussion");
  if (!isDiscussion && !argv.includes("--pdf")) {
    process.stdout.write(md + "\n");
    return;
  }
  const stamped = stampedForPublishing(md, { allowDirty: argv.includes("--allow-dirty-read-set") });
  if (isDiscussion) publishDiscussion(stamped);
  if (argv.includes("--pdf")) {
    renderPdfEdition(stamped, { outFlag: flagValueOf(argv, "--out"), release: argv.includes("--release") });
  }
}

/**
 * REFUSE, DO NOT WARN, and the reason is the render itself: this document is produced at 08:00
 * unattended. A warning in a log nobody reads is exactly how the false sentence would have shipped —
 * which it nearly did (#90), and was caught only because a person happened to re-read it.
 *
 * The refusal names the entry, its claim and what moved, so re-affirming is a ten-second act rather than
 * an investigation. `--allow-dirty-read-set` deliberately does NOT override it: that flag is about which
 * COPY of the read set is quoted, and this is about whether a quoted sentence still describes the world.
 * It runs before the markdown is built, because a stale claim should not be rendered at all and this is the cheaper refusal.
 * It compares when an issue closed as well as whether it did, because the moment it moved is part of the question.
 * @param achievements the achievements the edition cites
 */
function refuseIfTheWorldMoved(achievements: any[]) {
  const moved = movedAchievements(achievements);
  if (moved.length === 0) return;
  reportMoved(moved);
  process.exit(1);
}

/**
 * The achievements whose written claim has outlived the issue it cites, or none when nothing is cited.
 * @param achievements the achievements the edition cites
 */
function movedAchievements(achievements: any[]) {
  const cited = achievements.map((a) => a.issue).filter((n: any) => n !== undefined);
  if (cited.length === 0) return [];
  const issueState = Object.fromEntries(
    issues().map((i: any) => [String(i.number), { state: i.state, closedAt: i.closedAt ?? null }]));
  return achievementsWhoseWorldMoved({ achievements, issueState });
}

/**
 * Prints the achievements that moved, each with its claim and what moved, and says how to re-affirm them.
 * @param moved the achievements whose world moved
 */
function reportMoved(moved: ReturnType<typeof movedAchievements>) {
  console.error(`REFUSING to render: ${moved.length} achievement(s) in docs/board/reported/ have `
    + "outlived what they were written against. Section 3 is the one part of this document no gate "
    + "computes, so it is also the one nothing re-checks -- and an entry that is true when written stays "
    + "in the file after it stops being true.\n");
  for (const { index, claim, why } of moved) {
    console.error(`  achievements[${index}]  ${claim}\n      ${why}\n`);
  }
  console.error("This does NOT say the claims are false -- it says nobody has looked since the world "
    + "moved. Re-affirm an entry with an `affirmed` field saying why it still stands, or retire it.");
}

/**
 * THE PDF, OPTIONAL SINCE #1290: kept for a day a file is wanted, and `--release` still means something only
 * beside it. The scheduled edition renders none and creates no release draft.
 * The PDF goes to Documents, where the chairman looks, because a board document is a deliverable rather than a log.
 * It is kept out of the repository because runs/ is shared, and a PDF written there every morning would be a writer no guard was designed for.
 * The intermediate HTML is Chrome's input rather than a deliverable, so it goes to a temporary folder.
 * @param stamped the edition's Markdown, already stamped for publishing
 * @param opts the options
 * @param opts.outFlag the folder given on the command line, or undefined
 * @param opts.release whether the PDF is also put on a draft release
 */
function renderPdfEdition(stamped: string, { outFlag, release }: PdfEditionOptions) {
  const outDirectory = outFlag
    ?? path.join(process.env.HOME ?? ROOT, "Documents", `${path.basename(HOME_CHECKOUT)}-board-reports`);
  mkdirSync(outDirectory, { recursive: true });
  const stem = `a11ign-board-${editionDay()}`;
  const html = writeTemporaryHtml(stamped, stem);
  const pdf = path.join(outDirectory, `${stem}.pdf`);
  renderPdfWithChrome(html, pdf);
  process.stdout.write(`${pdf}\n`);
  if (release) publishToDraftRelease(pdf);
}

/**
 * Writes the intermediate HTML into a temporary folder and returns its path.
 * @param stamped the edition's Markdown, already stamped for publishing
 * @param stem the file name without its extension
 */
function writeTemporaryHtml(stamped: string, stem: string) {
  const directory = mkdtempSync(path.join(tmpdir(), "board-"));
  const html = path.join(directory, `${stem}.html`);
  writeFileSync(html, `<!doctype html><meta charset="utf-8"><title>${stem}</title>`
    + `<style>${PAGE_CSS}</style>${toHtml(stamped)}`);
  return html;
}

/**
 * HEADLESS CHROME, not pandoc or a PDF library. Chrome is already on this machine because the capture
 * fleet needs a Chromium; pandoc is not installed and would make the board's daily document depend on
 * an operator running `brew install`. A dependency the board's report cannot be produced without is a
 * worse risk than a slightly plainer typeface.
 * @param html the intermediate HTML file Chrome prints from
 * @param pdf the PDF file to write
 */
function renderPdfWithChrome(html: string, pdf: string) {
  const chrome = chromeOrRefuse();
  console.error(`Using ${chrome}`);
  execFileSync(chrome, ["--headless", "--disable-gpu", "--no-pdf-header-footer",
    `--print-to-pdf=${pdf}`, `file://${html}`], { stdio: "pipe" });
}

/** The Chrome to render with; when there is none, says why and ends the process with exit 2. */
function chromeOrRefuse(): string {
  try {
    return resolveChromeBinary();
  } catch (error) {
    console.error(`REFUSING to render: ${(error as MessageCarrier).message}`);
    process.exit(2);
  }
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
 *
 * Injectable for the "not found" and "found on PATH" branches, which cannot be exercised
 * deterministically against this machine's REAL filesystem and PATH -- this Mac has the real Chrome
 * installed at the real candidate path, so a test asserting "not found" would have to delete it.
 * @param dependencies the stand-ins for the environment, for tests
 * @param dependencies.env the environment variables, process.env by default
 * @param dependencies.exists the function that says whether a path exists
 * @param dependencies.which the function that finds a name on PATH
 */
export function resolveChromeBinary(dependencies: ChromeDependencies = {}) {
  const environment = dependencies.env ?? process.env;
  const doesExist = dependencies.exists ?? existsSync;
  const which = dependencies.which ?? ((name) => spawnSync("which", [name], { encoding: "utf8" }).stdout?.trim() ?? "");
  const override = environment[CHROME_ENV_VAR];
  if (override) return checkedOverride(override, doesExist);
  const found = chromeCandidateOnDisk(doesExist) ?? chromeOnPath(which);
  if (found) return found;
  throw new Error("No Chrome or Chromium found. Checked the usual macOS and Linux install locations, plus "
    + `PATH for ${CHROME_PATH_NAMES.join(", ")}. Install one, or set ${CHROME_ENV_VAR} to its path.`);
}

/**
 * The override the environment names, which must exist: it is never silently replaced by the search.
 * @param override the path the environment variable names
 * @param doesExist the function that says whether a path exists
 */
function checkedOverride(override: string, doesExist: PathCheck) {
  if (!doesExist(override)) {
    throw new Error(`${CHROME_ENV_VAR}=${override} does not exist. Unset it to use the built-in search, `
      + "or point it at a real Chrome/Chromium executable.");
  }
  return override;
}

/**
 * The first fixed candidate path that exists, or undefined.
 * @param doesExist the function that says whether a path exists
 */
function chromeCandidateOnDisk(doesExist: PathCheck) {
  for (const candidate of CHROME_CANDIDATES) {
    if (doesExist(candidate)) return candidate;
  }
  return undefined;
}

/**
 * The first fixed name that PATH resolves to a binary, or undefined.
 * @param which the function that finds a name on PATH
 */
function chromeOnPath(which: NameLookup) {
  for (const name of CHROME_PATH_NAMES) {
    const found = which(name);
    if (found) return found;
  }
  return undefined;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
