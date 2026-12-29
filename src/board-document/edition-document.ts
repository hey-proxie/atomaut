/**
 * The edition's Markdown: the sections in the order the board reads them, assembled from the facts and the summary.
 */
import type { BoardData } from "../board/board-data.types.ts";
import { isShaped } from "../trace/shaped.ts";
import { appendix } from "./appendix-sections.ts";
import { decisionsSection, demonstrableSection, longDate, outsideUserSection, releaseDateSection } from "./edition-body-sections.ts";
import type { EditionOptions } from "./edition-document.types.ts";
import { fleetAskSection } from "./fleet-ask-section.ts";
import type { EditionSummary } from "./index.types.ts";

/**
 * It stays exported so the renderer test builds a real document without rendering a PDF or touching GitHub.
 * A late edition says so in its own header, because a caveat delivered beside the document does not travel with it.
 * @param editionFacts the facts the edition is built from
 * @param summary the hand-written summary, left out when there is none
 * @param options how the edition is marked, when it is a late one
 * @param options.lateAt the London time a late edition was written
 */
export function document(editionFacts: unknown, summary?: EditionSummary, options?: EditionOptions) {
  return editionMarkdown(boardDataOf(editionFacts), summary, options);
}

/**
 * The sections in the order the board reads them.
 * @param facts the facts the edition is built from
 * @param summary the hand-written summary, left out when there is none
 * @param options how the edition is marked, when it is a late one
 */
function editionMarkdown(facts: BoardData, summary?: EditionSummary, options?: EditionOptions) {
  return [
    `# a11ign — board report, ${longDate(new Date().toISOString())}`,
    "",
    ...(options?.lateAt ? [`**LATE EDITION, published ${options.lateAt}.**`, ""] : []),
    "*a11ign drives a real screen reader through real navigation to assess the accessibility "
    + "failures that automated scanners structurally cannot reach. Nothing is published yet.*",
    "",
    ...(summary ? ["## Executive summary", "", summary.text, ""] : []),
    releaseDateSection(facts), "", outsideUserSection(), "", demonstrableSection(facts), "", decisionsSection(facts), "", fleetAskSection(facts), "", appendix(facts),
  ].join("\n");
}

/**
 * A published caller hands the facts in as it has them, so they are checked once here.
 * @param editionFacts the facts the edition is built from
 */
function boardDataOf(editionFacts: unknown): BoardData {
  if (!isShaped<BoardData>(editionFacts)) throw new TypeError("board-document: the edition's facts must be an object");
  return editionFacts;
}
