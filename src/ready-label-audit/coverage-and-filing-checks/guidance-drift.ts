/**
 * The check that the two copies of the filing rule, `docs/row-filing.md` and the milestone's description, still state the same claims.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { rows as hostRows } from "../../plugins/rows.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { OUT_OF_RELEASE_MILESTONE } from "../../project/project-vocabulary.ts";
import { trackerRepository } from "../tracker-walk/audit-scope.ts";
import { ghRun } from "../tracker-walk/page-walk.ts";
import type { GuidanceDrift } from "./guidance-drift.types.ts";

/**
 * The claims both copies of the out-of-release rule must state, each matched by its load-bearing part.
 * `docs/row-filing.md` and the milestone description carry one rule, and two copies with nothing comparing them is the defect this check exists for.
 * Each claim is matched by its load-bearing part, never as a frozen sentence, because the copies differ in punctuation and quotes, and a whole-sentence match would fail on a comma.
 */
const GUIDANCE_CLAIMS: [string, RegExp][] = [
  ["one question", /answers one question/i],
  ["the question itself", /does this block the 20 september publish/i],
  ["not unimportant", /does not mean unimportant/i],
  ["the spelling", /out of release, ready/i],
  ["where importance is said", /importance is said by the ready order/i],
];

const ROW_FILING_DOC = "docs/row-filing.md";

/** Reads both copies, compares them through `guidanceDrift`, and prints what drifted. */
export function reportGuidanceDrift() {
  const document = readRowFilingDocument();
  const drift = guidanceDrift(document, milestoneDescriptionOrNull());
  if (!drift.readable) {
    reportUnreadableMilestone();
    return 1;
  }
  reportGuidanceGone(drift);
  return drift.missingFromDoc.length + drift.missingFromMilestone.length;
}

/**
 * The milestone's description, or null when it cannot be read: a missing scope or a renamed milestone is a fault the caller reports as unknown.
 */
function milestoneDescriptionOrNull(): string | null {
  try {
    return hostRows().milestoneDescriptionOf({ repo: trackerRepository(), title: OUT_OF_RELEASE_MILESTONE, run: ghRun() });
  } catch (error) {
    void error;
    return null;
  }
}

/** Says that the milestone description could not be read, so its agreement with the doc is unknown. */
function reportUnreadableMilestone(): void {
  process.stdout.write(`  the \`${OUT_OF_RELEASE_MILESTONE}\` milestone description could not be read, so whether it `
    + `still carries ${ROW_FILING_DOC}'s rule is UNKNOWN -- not the same as agreeing with it\n`);
}

/**
 * One line per claim that a copy of the rule no longer states.
 * @param drift the claims each copy is missing
 */
function reportGuidanceGone(drift: GuidanceDrift): void {
  for (const [where, gone] of [[ROW_FILING_DOC, drift.missingFromDoc],
    [`the \`${OUT_OF_RELEASE_MILESTONE}\` milestone description`, drift.missingFromMilestone]]) {
    for (const claim of gone) {
      process.stdout.write(`  ${where} no longer states "${claim}" -- the other copy still does, so one of `
        + `them has drifted and ${ROW_FILING_DOC} is the one a filer reads\n`);
    }
  }
}

/**
 * The project's filing guidance, read from the project's checkout, which is the home directory of this repository.
 * Counting directories up from `src` broke when a package split moved this file, so the path is anchored to the home checkout instead.
 */
export function readRowFilingDocument() {
  return readFileSync(join(HOME_CHECKOUT, ROW_FILING_DOC), "utf8");
}

/**
 * Collapses every run of whitespace to one space, so a claim wrapped across lines still matches.
 * @param text the text to collapse
 */
const flattenWhitespace = (text: string): string => text.replaceAll(/\s+/g, " ");

/**
 * Which claims each copy of the rule is missing. This is a deletion detector, not a drift detector: a rule deleted from one copy is caught, but a rule reworded is reported as deleted, and a rule inverted is not caught at all.
 * Only comparing meaning would fix both, and that is not available, so the name is the fix. A false red is a real cost, since it reddens the nightly audit until the copies are re-synced; the remedy is to re-sync the copies, never to loosen a pattern.
 * The spelling claim is the least fragile, because both copies quote it and the pattern matches inside the quotes. A red on it means somebody edited the literal a filer is meant to type, so it is acted on first.
 * A null description is unknown, reported as unreadable rather than as drift, because a missing scope or a renamed milestone is a different fault with a different fix.
 * Whitespace is collapsed before matching, because Markdown wraps lines and the milestone description does not. An empty description counts as absent, so it reads as unreadable, not as dropping every claim.
 * @param document `docs/row-filing.md`'s text
 * @param description the `Out of release` milestone's description
 */
function guidanceDrift(document: string, description: string | null): GuidanceDrift {
  const missing = (text: string) =>
    GUIDANCE_CLAIMS.filter(([, pattern]) => !pattern.test(flattenWhitespace(text))).map(([name]) => String(name));
  const isPresent = typeof description === "string" && description.trim() !== "";
  return {
    readable: isPresent,
    missingFromDoc: missing(document),
    missingFromMilestone: isPresent ? missing(String(description)) : [],
  };
}
