#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: say whether today's board edition exists as a Discussion (exit 0 yes, 1 no, 2 could not ask)
import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { gh, REPO } from "./board-data.ts";
import type { CategoryNode, EditionDayInput, EditionExistsInput, EditionNode, EditionPublication, OutsideBoardReaders, PublishEditionInput, ScheduledRunInput } from "./board-discussion.types.ts";
import { HOME_SETTINGS } from "../project/project-config.ts";
import { rows } from "../plugins/rows.ts";
import { decisionSwitchesPath, readSwitches } from "../decisions/decision-provider.ts";
import { printDiagnostic, processState } from "../routes/triage-provider.ts";

export const EDITION_CATEGORY_SLUG = "board-editions";

/**
 * THE DATE AN EDITION IS FILED UNDER, IN LONDON -- decided here ONCE (#1302), and imported by every script
 * that names an edition's day: the Discussion's title, the republish gate, the summary file the render reads,
 * and the summary check that warns when it is missing.
 *
 * LONDON, NOT UTC, because the edition's day is the board's day, and between 00:00 and 01:00 London in
 * summer the two differ. This was a UTC slice until #1302, while `board-summary-check.ts` already asked for
 * London's day for exactly that reason, so two copies of "today" disagreed for one hour a night. Measured on
 * #1295's review: a republish dispatched at 00:30 London found YESTERDAY's Discussion and was permitted. Its
 * freshness refusal then told the operator to rewrite the summary, and doing so updated yesterday's edition.
 * At the scheduled 08:13 London run the two zones agree, so nothing that runs on schedule changes.
 *
 * @param now the moment to file under a day, defaulting to now
 * @returns YYYY-MM-DD in Europe/London
 */
export const editionDay = (now: Date = new Date()): string => new Intl.DateTimeFormat("en-CA",
  { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

/**
 * ONE POST PER DATE, TITLED BY THE DATE -- the title is the key both republish and the late path look up.
 * @param day the date the edition is for, as YYYY-MM-DD
 */
export const editionTitle = (day: string) => `Board report — ${day}`;

const [OWNER, NAME] = REPO.split("/", 2);

/**
 * Create the date's edition, or UPDATE it in place when it exists -- a republish replaces the document the
 * board has rather than adding a second post beside it, as `gh release upload --clobber` did for the PDF.
 *
 * The edition is a Discussion, not a draft release: a draft creates no tag, is visible only to write-access accounts, and is the least portable object on a repository move.
 * @param args the date, the document's body, and the runner
 * @param args.day the date the edition is for
 * @param args.body the edition's document
 * @param args.run the `gh` runner, or the default
 */
export function publishEdition({ day, body, run = gh }: PublishEditionInput): EditionPublication {
  const { repositoryId, categoryId, edition } = lookUpEdition({ day, run });
  if (edition) {
    rows().updateDiscussion({ discussionId: edition.id, body, run });
    return { url: edition.url, action: "updated" };
  }
  const created = rows().createDiscussion({ repositoryId, categoryId, title: editionTitle(day), body, run });
  return { url: created.createDiscussion.discussion.url, action: "created" };
}

/**
 * The repository, the category and the date's edition if it exists. Every failure THROWS.
 *
 * The category is resolved by slug on every run, never typed as an id: an id is per-repository, and a repository move gives the category a new one.
 * @param args the date and the runner
 * @param args.day the date the edition is for
 * @param args.run the `gh` runner, or the default
 */
export function lookUpEdition({ day, run = gh }: EditionDayInput) {
  const repository = rows().discussionCategoriesOf({ owner: OWNER, name: NAME, run }).repository;
  const categoryId = categoryIdFor(repository.discussionCategories.nodes);
  const nodes = rows().discussionEditionsOf({ owner: OWNER, name: NAME, categoryId, run }).repository.discussions.nodes;
  return { repositoryId: repository.id, categoryId, edition: editionFor(nodes, editionTitle(day)) };
}

/**
 * PURE. The category's id, or a refusal saying what to do -- never another category's id.
 * An absent category refuses rather than falling back to General or posting uncategorised: a board document published into the wrong category looks exactly like success.
 * @param nodes the repository's Discussion categories
 * @param slug the slug to find, by default `board-editions`
 */
export function categoryIdFor(nodes: CategoryNode[], slug: string = EDITION_CATEGORY_SLUG): string {
  const found = nodes.find((n) => n.slug === slug);
  if (found) return found.id;
  throw new Error(`REFUSING to publish the board edition: this repository has no Discussion category with `
    + `slug "${slug}" (it has: ${nodes.map((n) => n.slug).join(", ") || "none"}).\n`
    + "Create \"Board editions\" in the repository's Discussions settings. It is a web-UI step for an admin: "
    + "no API mutation creates a category. Nothing was posted, and nothing is posted to another category.");
}

/**
 * PURE. The edition titled for this date, or null. TWO is a refusal: an update has to land on the edition
 * the board already has, and with two of them either choice could be the wrong one.
 * @param nodes the Discussions in the category
 * @param title the title the edition carries
 */
export function editionFor(nodes: EditionNode[], title: string) {
  const matches = nodes.filter((n) => n.title === title);
  if (matches.length > 1) {
    throw new Error(`REFUSING: ${matches.length} Discussions are titled "${title}" `
      + `(${matches.map((n) => n.url).join(", ")}). One post per date is the contract; delete the duplicate by `
      + "hand, then re-run.");
  }
  return matches[0] ?? null;
}

/**
 * Does the date's edition exist? A FAILED LOOKUP READS AS "YES", deliberately: the late path asks this to
 * stop a late edition CREATING a document beside one the board already has, so the safe answer when GitHub
 * cannot be asked is the one that refuses. The reason is printed, so the refusal is not a mystery.
 * @param args the date, the runner, and the seam a warning is said through
 * @param args.day the date the edition is for
 * @param args.run the `gh` runner, or the default
 * @param args.warn the seam a warning is said through
 */
export function todaysEditionExists({ day, run = gh, warn = (line) => console.error(line) }: EditionExistsInput) {
  try {
    return lookUpEdition({ day, run }).edition !== null;
  } catch (error) {
    warn("Could not ask whether today's edition exists, so answering YES (the answer that refuses): "
      + String((error as Error)?.message ?? error));
    return true;
  }
}

/**
 * THE OUTSIDE HOME OF THE BOARD (agent-org#1574, of "agent-org stands alone"). `outside.board` in the project's `.agent-org/decisions.json`, read by the reader every other key uses, so
 * an absent file, an absent key and a malformed file are all OFF. ON means a scheduled workflow in agent-org's own repository acts on the project's board beside the project's own job.
 */
export const OUTSIDE_BOARD_FLAG = "outside.board";

/**
 * THE SECOND ACTOR DOES NOTHING, AND ONLY A SCHEDULED RUN IS ONE. With the flag on, two schedules write the same day's edition (the project's job and the outside home), and whichever runs
 * second finds it written. A `workflow_dispatch` is a person asking for the work (the republish path replaces a document on purpose), and a run outside Actions has no event: neither is skipped.
 * With the flag off nothing changes for anyone, which is the shipped state.
 * @param args whether the outside home is on, and the environment the run reads
 * @param args.on whether `outside.board` is on
 * @param args.env the environment the run reads its event from
 */
// eslint-disable-next-line unicorn/consistent-boolean-name -- a function named for the scheduled run it checks; the rule asks for a question word on a boolean-returning function, and the name is imported by three files
export const scheduledRunFindsWorkDone = ({ on, env: environment = process.env }: ScheduledRunInput): boolean => on && environment.GITHUB_EVENT_NAME === "schedule";

/**
 * The URL of the date's edition Discussion, or null when there is none OR GitHub could not be asked. A failed ask is "not found" here, unlike {@link todaysEditionExists}: that one stops a
 * late edition from creating a second document, and this one decides whether to skip work, where skipping on a failed read would publish nothing and say it was done.
 * @param args the date and the runner
 * @param args.day the date the edition is for
 * @param args.run the `gh` runner, or the default
 */
export function editionUrlIfPublished({ day, run = gh }: EditionDayInput): string | null {
  try {
    return lookUpEdition({ day, run }).edition?.url ?? null;
  } catch {
    return null;
  }
}

const EXIT_ABSENT = 1;
const EXIT_CANNOT_ASK = 2;
const EXIT_OFF = 1;

/**
 * The status discriminates: the republish step refuses on 1 and 2 alike, but "absent" and "could not ask" send the reader to different places, so they are different codes as well as different words.
 */
export function main() {
  refuseUnknownFlags(["--exists", "--outside-on"], { entry: import.meta.url, command: "node packages/agent-org/src/board/board-discussion.ts" });
  if (process.argv.includes("--outside-on")) reportOutsideBoard();
  if (!process.argv.includes("--exists")) {
    console.error("usage: node packages/agent-org/src/board/board-discussion.ts --exists | --outside-on");
    process.exit(EXIT_CANNOT_ASK);
  }
  reportEdition();
}

function reportOutsideBoard() {
  const isOn = outsideBoardOn();
  console.error(`${OUTSIDE_BOARD_FLAG} is ${isOn ? "on" : "off"} in ${decisionSwitchesPath(HOME_SETTINGS)}`);
  process.exit(isOn ? 0 : EXIT_OFF);
}

function reportEdition() {
  const day = editionDay();
  const found = lookUpEditionOrExit(day);
  if (!found.edition) {
    console.error(`No board edition titled "${editionTitle(day)}" in "${EDITION_CATEGORY_SLUG}".`);
    process.exit(EXIT_ABSENT);
  }
  process.stdout.write(`${found.edition.url}\n`);
}

function lookUpEditionOrExit(day: string) {
  try {
    return lookUpEdition({ day });
  } catch (error) {
    console.error(`CANNOT ASK whether the ${day} board edition exists: `
      + String((error as Error)?.message ?? error));
    process.exit(EXIT_CANNOT_ASK);
  }
}

export function outsideBoardOn({ path = decisionSwitchesPath(HOME_SETTINGS), diagnostic = printDiagnostic, read = readFileSync }: OutsideBoardReaders = {}): boolean {
  const switches: Readonly<Record<string, boolean | undefined>> = readSwitches(path, { diagnostic, state: processState, read });
  return switches[OUTSIDE_BOARD_FLAG] === true;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
