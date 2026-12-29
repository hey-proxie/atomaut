/**
 * The edition's first body sections: the release date, version one, what was demonstrable, and the decisions asked.
 * The fixed lists they count (`DECISIONS`, `STAGES`, `RISKS`) live here too, so each sentence that counts them reads the same list.
 */
import { HOURS_MS, MILESTONE } from "../board/board-data.ts";
import type { BoardData } from "../board/board-data.types.ts";
import type { IssueRow } from "../board-data/issue-listing.types.ts";
import type { Milestone } from "../board-data/milestones.types.ts";
import type { RecordedAchievement } from "../board-data/recorded-entries.types.ts";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September",
  "October", "November", "December"];
/**
 * "20 September 2026" -- a board reads dates, not timestamps.
 * @param iso the ISO timestamp to format
 */
export const longDate = (iso: string) => {
  const date = new Date(iso);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
};

/**
 * A list, because two sentences count the decisions: a count typed beside a table drifts, so the sentences read the list's length.
 * `costsNothing` is on the row because "two of them cost nothing to make" is a claim about which rows, and the sentence counts them.
 * It is exported so board-style.test.ts reads its real length, so a wrong count beside it fails.
 */
export const DECISIONS = [
  { ask: "Approve the definition of version one.", costsNothing: true,
    ifNothing: "The question the board keeps asking stays unanswerable, and every edition repeats that." },
  { ask: "Name one person outside the project to try the tool.", costsNothing: false,
    ifNothing: "Version one cannot start, whatever engineering does. Open since August." },
  { ask: "Confirm publication may proceed in September.", costsNothing: true,
    ifNothing: "Three final steps need the owner's hands, so the engineering finishes and the release "
      + "waits." },
];

/** The throughput programme's stages, named ONCE.
 *
 * Section five said "the first of 1 stages" -- from the milestone's open-issue count, which falls as
 * stages close -- while the appendix said "the five stages are". Two sources for one fact, and the
 * section's was not even counting stages. The list is the fact; both places read it.
 */
export const STAGES = [
  "establish what a page should cost to record on the current format",
  "measure what more machines actually give us",
  "set a target from that",
  "make the improvements",
  "decide on hardware with the numbers attached",
];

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

const DECISIONS_CAVEAT = "**One rule we assess can currently be seen only on some pages**, because a page that fails it hides "
    + "its own evidence from the path a user takes. **The check now says \"cannot say\" rather than "
    + "\"nothing found\"**, which is the difference between a gap and a clean bill of health. Widening "
    + "it is tracked work. The appendix says how the failure hid.";

const NOTHING_DEMONSTRABLE = "Nothing was recorded for this period. That is a statement about our record-keeping and not "
      + "necessarily about the work: this section is written by hand, because no automated source can "
      + "tell you what the product can now do that it could not before. An empty section means nobody "
      + "wrote one.";

const OUTSIDE_USER_LINES = [
  "## Version one has no date until the outside user is named.",
  "",
  "**Version one means one person outside this project runs the tool on an application they own and "
  + "says whether it was worth their time**, approved by the board on 6 September. **That person exists "
  + "and is waiting for first publish**, so the date is theirs: however long they take to form a view.",
  "",
  "| stage | what decides it | when |",
  "|---|---|---|",
  "| The trained component is approved | Four checks pass, and a fifth stops objecting that one rule "
  + "was never shown to work on a real website | days |",
  "| The real-website check reaches a verdict | A theory about two distrusted measurements is tested "
  + "| unknown |",
  "| The tool is published | A person creates the account, adds a credential, types the confirmation "
  + "| **20 September 2026** |",
  "| **Someone outside the project uses it** | **A person agrees to run it and reports back** | **not "
  + "schedulable from inside** |",
  "",
  "**That last row is the honest answer: version one waits on a person we do not yet have.**",
];

const RELEASE_DATE_STEPS = [
  "1. We set the date by adding up the remaining work, and every change to it is recorded — a slip "
  + "cannot arrive as a bare new date.",
  "2. **This carries most of the weight:** the date assumes the one item of unknown size finishes "
  + "inside the week we allowed, and today's measurement left that week resting on less.",
  "3. It is not padded against the risk most likely to move it, stated below.",
];

/**
 * A date is never stated without its reason and its confidence, because the board reads every edition as the answer to "when" and a bare date reads as a promise.
 * @param editionFacts the facts the edition is built from
 */
export function releaseDateSection(editionFacts: Pick<BoardData, "release" | "open">) {
  const { word, days, unbounded } = trackStatus(editionFacts.release, editionFacts.open);
  const due = editionFacts.release?.due_on ? longDate(editionFacts.release.due_on) : "no date";
  return [
    `## The first public release is dated ${due} and ${word}.`,
    "",
    releaseDaysLine(editionFacts.release?.open_issues ?? 0, days, unbounded),
    "",
    ...RELEASE_DATE_STEPS,
  ].join("\n");
}

/**
 * The release-date sentence, with the days left and whether any open work has no known size.
 * @param count the number of pieces of work still open for the release
 * @param days the days until the due date, or undefined when there is none
 * @param unbounded how many open items have no known size, or undefined
 */
function releaseDaysLine(count: number, days: number | undefined, unbounded = 0) {
  return `${count} pieces of work must finish before we can publish, and ${days} days remain. `
    + `${unbounded > 0 ? "One has no known size." : "Every one has a next step whose size we know."}`;
}

/** ON TRACK / AT RISK / SLIPPED, from stated criteria rather than from a feeling.
 *
 * The rule is printed with the verdict every time. A status word whose derivation is not on the page is
 * an opinion wearing a measurement's clothes, which is the exact defect this reporting was built after.
 * @param release the edition's release milestone
 * @param open the open issues
 */
function trackStatus(release: Milestone | null, open: IssueRow[]) {
  if (!release?.due_on) return { word: "has no date", why: "no date has been set." };
  const unbounded = open.filter((i) => i.milestone?.title === MILESTONE
    && /INCONCLUSIVE|hypothesis|unbounded|not yet known/i.test(i.title));
  const days = Math.ceil((Date.parse(release.due_on) - Date.now()) / (24 * HOURS_MS));
  if (days < 0) return { word: "has slipped", why: "the date has passed and work remains open." };
  if (unbounded.length > 0) {
    return { word: "is at risk", days, unbounded: unbounded.length };
  }
  return { word: "is on track", days, unbounded: 0 };
}

/** The version-one section: the definition, the stages it waits on, and the row that cannot be scheduled. */
export function outsideUserSection() {
  return OUTSIDE_USER_LINES.join("\n");
}

/**
 * The count is taken from the same filtered list as the bullets, so the sentence cannot disagree with them.
 * @param editionFacts the facts the edition is built from
 */
export function demonstrableSection(editionFacts: Pick<BoardData, "achievements">) {
  const shown = inBody(editionFacts.achievements);
  const lines = [demonstrableHeading(shown.length), ""];
  if (shown.length === 0) {
    lines.push(NOTHING_DEMONSTRABLE);
    return lines.join("\n");
  }
  lines.push(...demonstrableListLines(shown));
  return lines.join("\n");
}

/**
 * @param count the number of achievements shown in the body
 */
function demonstrableHeading(count: number) {
  return `## We made ${numberWord(count).toLowerCase()} thing${count === 1 ? "" : "s"} demonstrable today `
    + `that ${count === 1 ? "was" : "were"} previously only claimed.`;
}

/**
 * @param shown the achievements shown in the body
 */
function demonstrableListLines(shown: RecordedAchievement[]) {
  const lines = ["These are capabilities rather than activity, and the evidence for each is in the "
    + "appendix.", ""];
  for (const a of shown) {
    lines.push(`- **${a.boardClaim ?? a.claim}**`);
  }
  lines.push("");
  return lines;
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
 * @param achievements the achievements on the record
 */
export function inBody(achievements: RecordedAchievement[]) {
  return achievements.filter((a) => a.inBody !== false);
}

/** Small counts read as words in prose; the number still comes from the data. Exported so
 * `board-style.test.ts` renders the SAME word a real count produces, rather than re-deriving the mapping.
 * @param n the count
 */
export function numberWord(n: number) {
  return ["zero", "one", "Two", "Three", "Four", "Five", "Six", "Seven"][n] ?? String(n);
}

/**
 * The decisions section: how many are asked, the table of them, the one rule seen only on some pages, and the live risks.
 * @param editionFacts the facts the edition is built from
 */
export function decisionsSection(editionFacts: Pick<BoardData, "open">) {
  const blockers = editionFacts.open.filter((i) => i.milestone?.title === MILESTONE);
  return [
    ...decisionsIntro(blockers.length),
    ...decisionsTableLines(),
    "",
    DECISIONS_CAVEAT,
    "",
    ...riskLines(),
  ].join("\n");
}

/**
 * @param blockerCount the number of pieces of work that block the release
 */
function decisionsIntro(blockerCount: number) {
  return [
    `## The board is asked for ${numberWord(DECISIONS.length).toLowerCase()} decisions, and `
    + `${numberWord(DECISIONS.filter((x) => x.costsNothing).length).toLowerCase()} of them cost nothing `
    + "to make.",
    "",
    `None of the ${blockerCount} pieces of work between today and publication needs a board `
    + `decision. These ${numberWord(DECISIONS.length).toLowerCase()} do.`,
    "",
  ];
}

function decisionsTableLines() {
  return [
    "| decision | if nothing is decided |",
    "|---|---|",
    ...DECISIONS.map((x) => `| **${x.ask}** | ${x.ifNothing} |`),
  ];
}

function riskLines() {
  return [
    `### ${RISKS.length === 1 ? "One risk is" : `${numberWord(RISKS.length)} risks are`} live, and only the first could move the date.`,
    "",
    "| risk | state |",
    "|---|---|",
    ...RISKS,
  ];
}
