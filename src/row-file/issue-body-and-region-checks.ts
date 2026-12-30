/**
 * Whether a row body may be filed: the checks `gh issue create` is held behind, in their order. The checks of a Region against its repository, the reading of the
 * filing's arguments and its flags are in `issue-body-and-region-checks/`.
 */
import { acceptancePathsReason } from "../acceptance-commands/suite-and-checkout-commands/acceptance-path-existence.ts";
import { handRunAcceptanceReason } from "../acceptance-commands/suite-and-checkout-commands/checkout-tsx-and-token-refusals.ts";
import { labFetchPathReason } from "../acceptance-commands/suite-and-checkout-commands/lab-fetch-path-checks.ts";
import { extractAcceptanceSection } from "../acceptance-commands/suite-and-checkout-commands/pr-body-section-reading.ts";
import { leakRefusalReason } from "../lib/leak-patterns.ts";
import { builtInCheckoutOf } from "../project/built-in-checkout.ts";
import { bareRstestRunReason, missingTemplateFields, wholeSuiteAcceptanceReason } from "../row-claim/eligibility/template-fields-rule.ts";
import type { FileRefusalOptions } from "./issue-body-and-region-checks.types.ts";
import { openCheckTranscriptRefusal } from "./issue-body-and-region-checks/open-check-transcript.ts";
import { bareKeyedRegionReason, regionRefusalReason } from "./issue-body-and-region-checks/region-repository-refusals.ts";
import { isSpecBlockFlagSet, specBlockRefusal } from "./issue-body-and-region-checks/spec-block-reading.ts";
import { unreadableWaitReason } from "./issue-body-and-region-checks/waiting-and-blocked-by-checks.ts";

/**
 * The `row-file:` refusal a check's reason makes, or `null` when the check passed (an empty reason passed).
 * @param reason the check's reason, empty when it passed
 */
const rowFileRefusalOf = (reason: string | null): string | null => (reason ? `row-file: ${reason}` : null);

const NO_BODY_REFUSAL = "row-file: no --body or --body-file (or --body-file -) found in these arguments -- this tool "
  + "cannot check a body it cannot read, so it refuses rather than filing one unchecked. Pass one of "
  + "them so the three required sections (Region, Acceptance, Open-check) can be checked before this "
  + "reaches GitHub.";

/**
 * Refuses a row body before `gh` files it, or returns `null` when every check passed. A leak is checked before the template shape, on its own facts, so it is refused whether or not the rest of the body is well-formed.
 * Presence is checked before content, because a missing section and a whole-suite command need different fixes. A command that can run but never pass, such as `rstest run` without the test's config, is refused as such. The fourth capability is refused beside the classifier whose verdict it moves earlier; this file owns only the call.
 * The path checks come last, because a whole-suite command names no path and must be refused for what it is, not for naming nothing; and a `runs/` path is never refused as absent, so nothing else would look at it.
 * @param body the row's body, or null when no body flag was given
 * @param options the checks' switches
 * @param options.specBlock whether the spec-block rule is on; absent, the project's flag decides
 */
export function fileRefusalReason(body: string | null, options: FileRefusalOptions = {}): string | null {
  if (body === null) return NO_BODY_REFUSAL;
  return shapeRefusal(body) ?? specAndCommandRefusal(body, options);
}

function shapeRefusal(body: string): string | null {
  const leak = leakRefusalReason(body);
  if (leak) return `row-file: ${leak}`;
  const missing = missingTemplateFields(body);
  if (missing.length > 0) return missingSectionsRefusal(missing);
  return unreadableWaitReason(body) ?? regionRefusalOf(body) ?? rowFileRefusalOf(acceptanceShapeRefusal(body));
}

function missingSectionsRefusal(missing: string[]): string {
  return `row-file: REFUSING to file -- missing ${missing.join(", ")}. The issue template requires all `
    + "three (Region, Acceptance, Open-check) but the web form that enforces that does not apply to "
    + "`gh issue create`. Add the missing section(s) as a `## <Field>` heading with real content under "
    + "it, then file again -- whoever claims this row later has less context than you have right now.";
}

function specAndCommandRefusal(body: string, options: FileRefusalOptions): string | null {
  const specBlock = (options.specBlock ?? isSpecBlockFlagSet()) ? specBlockRefusal(body) : null;
  if (specBlock) return `row-file: ${specBlock}`;
  return commandRefusal(body);
}

function commandRefusal(body: string): string | null {
  const wholeSuite = wholeSuiteAcceptanceReason(body, "row-file");
  if (wholeSuite) return wholeSuite;
  const bareRstest = bareRstestRunReason(body, "row-file");
  if (bareRstest) return bareRstest;
  const handRun = handRunAcceptanceReason(body, "row-file");
  if (handRun) return handRun;
  const paths = acceptancePathsReason(body, "row-file", { builtInCheckout: builtInCheckoutOf(body) ?? undefined });
  if (paths) return paths;
  return labFetchPathReason(body, "row-file");
}

/**
 * The first region refusal: the Region, the bare keyed region, or the open-check transcript. The first of the three that refuses, asked in this order: `??` stops at the first refusal, so the later checks are not asked.
 * @param body the issue body
 * @returns the first region refusal, or null
 */
function regionRefusalOf(body: string): string | null {
  return rowFileRefusalOf(regionRefusalReason(body)) ?? rowFileRefusalOf(bareKeyedRegionReason(body)) ?? rowFileRefusalOf(openCheckTranscriptRefusal(body));
}

/**
 * `missingTemplateFields` checks only that the Acceptance heading exists, so this checks what the heading holds. The parser is called, never copied: which lines count as a header is `acceptance-commands.ts`'s rule, and a second copy here would drift from the one CI runs.
 * So this refuses exactly what that parser cannot read, `duplicate` and `missing`, and names the one-header forms that pass.
 * @param body the row's body
 */
export function acceptanceShapeRefusal(body: string): string | null {
  const section = extractAcceptanceSection(body);
  if (section.kind === "duplicate") return duplicateAcceptanceRefusal(section.occurrences.map((o) => `line ${o.line}: \`${o.text}\``).join("; "), section.occurrences.length);
  if (section.kind === "missing") {
    return "REFUSING to file -- the Acceptance section is present, but CI's acceptance parser finds nothing in it "
      + "(MISSING): no command under the heading, or `none` with no reason. Put a command under `## Acceptance` "
      + "in a fenced block, or write `## Acceptance: none — <reason>` with the reason stated.";
  }
  return null;
}

function duplicateAcceptanceRefusal(where: string, count: number): string {
  return `REFUSING to file -- the Acceptance section has ${count} headers, which CI's `
    + `acceptance parser reads as DUPLICATE and fails on: ${where}. Keep exactly one: \`## Acceptance: none — `
    + "<reason>` on the heading line itself, or a `## Acceptance` heading followed by a fenced command block.";
}
