// @ts-check
/**
 * Nothing runs on import: see the note in `board-report.ts`.
 */

import { requireBodyWithinCap } from "../board-document/body-word-cap.ts";
import { document } from "../board-document/edition-document.ts";
import { publishDiscussion, stampedForPublishing } from "../board-document/edition-publishing.ts";
import { requireLateEditionPermitted } from "../board-document/late-edition-gate.ts";
import { renderPdfEdition } from "../board-document/pdf/pdf-edition.ts";
import { refuseStaleAchievements } from "../board-document/stale-achievements.ts";
import { previewSummary, requirePublishedSummary } from "../board-document/summary-requirements.ts";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { collect, HOURS_MS } from "./board-data.ts";
import { editionDay, editionUrlIfPublished, outsideBoardOn, scheduledRunFindsWorkDone } from "./board-discussion.ts";

export { BODY_WORD_CAP, bodyCapRefusal, bodyOnly } from "../board-document/body-word-cap.ts";
export { DECISIONS, numberWord, RISKS, STAGES } from "../board-document/edition-body-sections.ts";
export { document } from "../board-document/edition-document.ts";
export { LATE_EDITION_CUTOFF, LATE_EDITION_EARLIEST, lateEditionRefusal, londonNowHHMM, minutesOfDay } from "../board-document/late-edition-gate.ts";
export { resolveChromeBinary } from "../board-document/pdf/chrome-binary.ts";
export { requireSummaryIsFresh, summaryFor } from "../board-document/summary-requirements.ts";

/**
 * It reads the same board-data.ts as the daily GitHub edition, so the two cannot disagree about a merge count or a blocker list.
 * A second scheduled run does nothing, because the edition is updated in place and would rewrite the one the first published.
 * The Discussion is published before the PDF, so a PDF render that fails cannot cost the board the edition.
 */
export function main() {
  refuseUnknownFlags(["--pdf", "--since", "--out", "--allow-dirty-read-set", "--release",
    "--late-edition", "--discussion"], { entry: new URL("../commands/board/board-document-cli.ts", import.meta.url).href, command: "pnpm run board:document" });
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
  const editionFacts = collect(flagValueOf(argv, "--since") ?? new Date(Date.now() - 24 * HOURS_MS).toISOString());
  refuseStaleAchievements(editionFacts.achievements);
  const md = document(editionFacts, summary ?? undefined, { lateAt });
  requireBodyWithinCap(editionFacts, md);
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
