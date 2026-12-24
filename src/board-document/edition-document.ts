/**
 * The edition's Markdown: the sections in the order the board reads them, assembled from the facts and the summary.
 */
import { longDate, releaseDateSection, outsideUserSection, demonstrableSection, decisionsSection } from "./edition-body-sections.ts";
import { fleetAskSection } from "./fleet-ask-section.ts";
import { appendix } from "./appendix-sections.ts";

/**
 * It stays exported so the renderer test builds a real document without rendering a PDF or touching GitHub.
 * A late edition says so in its own header, because a caveat delivered beside the document does not travel with it.
 * @param factSet the facts the edition is built from
 * @param summary the hand-written summary, or null when there is none
 * @param opts the options
 * @param opts.lateAt the London time a late edition was written
 */
export function document(factSet: any, summary?: { text: string; } | null, opts?: { lateAt?: string; }) {
  return [
    `# a11ign — board report, ${longDate(new Date().toISOString())}`,
    "",
    ...(opts?.lateAt ? [`**LATE EDITION, published ${opts.lateAt}.**`, ""] : []),
    "*a11ign drives a real screen reader through real navigation to assess the accessibility "
    + "failures that automated scanners structurally cannot reach. Nothing is published yet.*",
    "",
    ...(summary ? ["## Executive summary", "", summary.text, ""] : []),
    releaseDateSection(factSet), "", outsideUserSection(), "", demonstrableSection(factSet), "", decisionsSection(factSet), "", fleetAskSection(factSet), "", appendix(factSet),
  ].join("\n");
}
