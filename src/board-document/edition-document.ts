/**
 * The edition's Markdown: the sections in the order the board reads them, assembled from the facts and the summary.
 */
import { longDate, releaseDateSection, outsideUserSection, demonstrableSection, decisionsSection } from "./edition-body-sections.ts";
import { fleetAskSection } from "./fleet-ask-section.ts";
import { appendix } from "./appendix-sections.ts";
import type { EditionSummary } from "./index.types.ts";
import type { EditionOptions } from "./edition-document.types.ts";

/**
 * It stays exported so the renderer test builds a real document without rendering a PDF or touching GitHub.
 * A late edition says so in its own header, because a caveat delivered beside the document does not travel with it.
 * @param editionFacts the facts the edition is built from
 * @param summary the hand-written summary, or null when there is none
 * @param options how the edition is marked, when it is a late one
 * @param options.lateAt the London time a late edition was written
 */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- published as ./board-document: previewSummary gives null when none is written, and a caller may leave it out
export function document(editionFacts: any, summary?: EditionSummary | null, options?: EditionOptions) {
  return [
    `# a11ign — board report, ${longDate(new Date().toISOString())}`,
    "",
    ...(options?.lateAt ? [`**LATE EDITION, published ${options.lateAt}.**`, ""] : []),
    "*a11ign drives a real screen reader through real navigation to assess the accessibility "
    + "failures that automated scanners structurally cannot reach. Nothing is published yet.*",
    "",
    ...(summary ? ["## Executive summary", "", summary.text, ""] : []),
    releaseDateSection(editionFacts), "", outsideUserSection(), "", demonstrableSection(editionFacts), "", decisionsSection(editionFacts), "", fleetAskSection(editionFacts), "", appendix(editionFacts),
  ].join("\n");
}
