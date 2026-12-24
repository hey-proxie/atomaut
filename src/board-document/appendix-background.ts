/**
 * The appendix's background section: the tool's claims counted from the source, the throughput programme, and the rename's cost.
 */
import path from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { ROOT } from "../board/board-data.ts";
import { numberWord, STAGES } from "./edition-body-sections.ts";

/**
 * Why re-reading the library is expensive, and the programme opened for it.
 * @param lines the Markdown lines the appendix is building
 */
export function throughputBackground(lines: string[]) {
  renameBackground(lines);
  architectFindingBlocks(lines);
  accumulationBlock(lines);
  rereadingBlocks(lines);
  capacityBlocks(lines);
  distortBlock(lines);
  withdrawnBlock(lines);
  checkedBlocks(lines);
}

/**
 * @param lines the Markdown lines the appendix is building
 */
function architectFindingBlocks(lines: string[]) {
  pushBlock(lines, "### The architect's two findings, and what was done with each.");
  pushBlock(lines, "**Our development copies read one another's build output rather than their own**, because they "
    + "share one dependency folder between them — so building in your own copy changes nothing the tools "
    + "see, which cost an engineer an hour convinced a component was broken when it was faithfully using "
    + "two-hour-old code. The fix is a different dependency tool that gives each copy its own; it is "
    + "**scheduled for after publication**, because that tool sits on the publishing path and changing it "
    + "a fortnight before the one irreversible step is the wrong order.");
}

/**
 * @param lines the Markdown lines the appendix is building
 */
function accumulationBlock(lines: string[]) {
  pushBlock(lines, "**What accumulates on the single machine we run everything from is now measured rather than "
    + "guessed at** — thirty-six working copies, 4.4 gigabytes of them, a gigabyte of Python "
    + "environments, and a 417-megabyte local copy of the test library. **Each now gets a rule or a "
    + "recorded decision that it needs none**, rather than a clear-out that decays: the one accumulator "
    + "that was given a rule today is the one that stopped growing.");
}

/**
 * @param lines the Markdown lines the appendix is building
 */
function rereadingBlocks(lines: string[]) {
  pushBlock(lines, "### Why re-reading every test page is expensive, and the programme opened for it.");
  pushBlock(lines, "The tool learns from several thousand recordings of a screen reader reading web pages. "
    + "Changing anything that alters what those recordings contain means making them all again, which "
    + "costs hours of machine time — and that is why a list of improvements sits deferred. The "
    + `${numberWord(STAGES.length).toLowerCase()} stages are: ${STAGES.join("; ")}.`);
}

/**
 * @param lines the Markdown lines the appendix is building
 */
function capacityBlocks(lines: string[]) {
  pushBlock(lines, "### Why the capacity measure is not instrumented yet, and what the first design got wrong.");
  pushBlock(lines, "The measure is the gap between a session finishing a piece of work and being given the next. "
    + "The first design keyed it on who a row was assigned to — and **every session in this project "
    + "operates as the same account**, of which there are two assignable and nine sessions. It could "
    + "have recorded *assigned* and never *which*, accruing a week of data that could not answer the "
    + "question it was collected for. It now keys on a per-session label instead, which carries "
    + "attribution and timing in one mechanism.");
}

/**
 * @param lines the Markdown lines the appendix is building
 */
function distortBlock(lines: string[]) {
  pushBlock(lines, "**One thing that will distort the first week, recorded now so it cannot be read as progress:** "
    + "the rule for taking the next piece of work changed today, from taking it after reporting to "
    + "taking it before. The measured gap becomes structurally smaller from that moment. A first week "
    + "spanning the change will show an improvement that is a definition change rather than anyone "
    + "waiting less.");
}

/**
 * @param lines the Markdown lines the appendix is building
 */
function withdrawnBlock(lines: string[]) {
  pushBlock(lines, "**WITHDRAWN: a figure this board was given yesterday.** Yesterday's edition said our own "
    + "documentation claimed 12.4 seconds to record a page while measurement showed 48.7 — a fourfold "
    + "gap presented as the thing to explain. **Checked on 6 September against everything on disk, it "
    + "cannot be derived.** No document in the project produces 48.7, and the 12.4 comes from three "
    + "retired machines under an older recording format, measured as a median where the other number is "
    + "a rate. Three different things compared as one ratio. There is no fourfold gap, and the stage that "
    + "was to explain it is now the stage that establishes what a page should cost.");
}

/**
 * @param lines the Markdown lines the appendix is building
 */
function checkedBlocks(lines: string[]) {
  pushBlock(lines, "**What the same check did establish, on the sample it could read:** the four costliest steps "
    + "in recording a page are all the screen reader answering, and everything our own software controls "
    + "sums to under two and a half seconds. If that holds on the current machines, faster software is "
    + "not the lever.");
  pushBlock(lines, "**One figure to discard if the board has heard it: twelve format changes in thirty-two days "
    + "is not twelve re-readings of the library.** Five of those versions produced almost no recordings "
    + "at all, and grouping changes together is already done deliberately. We are measuring the true "
    + "rate and expect it several times lower.");
}

/**
 * Adds one block of Markdown and the blank line the document keeps after it.
 * @param lines the Markdown lines the appendix is building
 * @param text the block to add
 */
function pushBlock(lines: string[], text: string) {
  lines.push(text);
  lines.push("");
}

/**
 * What the rename costs, and why the naming rule is more than a coat of paint.
 * The document does not claim that the counts did not move, because nothing records yesterday's counts to compare with.
 * @param lines the Markdown lines the appendix is building
 */
function renameBackground(lines: string[]) {
  const counts = criteriaCounts();
  if (counts) {
    claimCountBlocks(lines, counts);
    claimMovedAndChangedBlocks(lines);
  }
  commitAuthorshipBlocks(lines);
  renameBlocks(lines);
}

/**
 * @param lines the Markdown lines the appendix is building
 * @param counts the criteria the tool claims, counted from the source
 */
function claimCountBlocks(lines: string[], counts: NonNullable<ReturnType<typeof criteriaCounts>>) {
  pushBlock(lines, "### What the tool claims about how many accessibility rules, and the one it withdrew.");
  pushBlock(lines, `Counted from the source rather than maintained by hand: **${counts.assessed} rules it `
    + `assesses**, **${counts.partial} it assesses in part**, and **${counts.reachable} it could reach `
    + "and does not yet.**");
}

/**
 * @param lines the Markdown lines the appendix is building
 */
function claimMovedAndChangedBlocks(lines: string[]) {
  pushBlock(lines, "**One of them nearly moved.** Content on hover or focus is "
    + "claimed as partly assessed. Downgrading it to *reachable* was ruled and then **refused by our "
    + "own coverage test**: the rule still produces findings, and calling it unassessed would document "
    + "a criterion we report on as one we do not. **Partial is true as written**, and it stays.");
  pushBlock(lines, "**What changed is what the check says when it cannot see.** A page that FAILS this rule "
    + "leaves its panel open, so the check compared a changed page against a changed page and found no "
    + "change. **On a page that passes, the same check is correct** — which is why it read as working "
    + "for exactly as long as it was only ever asked about pages that pass. It now speaks only from a "
    + "baseline it trusts and is silent otherwise, so the claim is narrower than it looked and true. "
    + "Widening it is tracked work.");
}

/**
 * @param lines the Markdown lines the appendix is building
 */
function commitAuthorshipBlocks(lines: string[]) {
  pushBlock(lines, "### Commit authorship, disclosed rather than listed as a risk.");
  pushBlock(lines, "An automated test overwrote our identity settings, so some saved changes carry the wrong "
    + "author's name — the count and its window are in the table above. **The settings are fixed; the "
    + "record is not**, and we leave it rather than rewrite history other people are building on. It is "
    + "here rather than among the risks because it changes no decision: it is disclosed so that nobody "
    + "discovers it and wonders what else was not mentioned.");
}

/**
 * @param lines the Markdown lines the appendix is building
 */
function renameBlocks(lines: string[]) {
  pushBlock(lines, "### The rename, and what it costs to do it before publication rather than after.");
  pushBlock(lines, "Three hundred and fifty-two files in the project mention the old name, and every one of the "
    + "six things we will publish changes its name. **Doing it now costs a fortnight's care; doing it "
    + "after publication would cost every person who had already installed it** — and there is nobody in "
    + "that position yet, which is exactly why now is the moment.");
  pushBlock(lines, "**The naming rule is what makes it worth more than a coat of paint.** A part that produces one "
    + "kind of evidence carries that in its name; a part belonging to the product itself never does. So "
    + "the screen-reader pieces say so, and the pieces that would serve any future kind of checking do "
    + "not. A second kind of checking can then join without a second rename, which is the debt this "
    + "avoids.");
}

/** How many WCAG criteria the tool claims what about, COUNTED FROM THE SOURCE OF TRUTH.
 *
 * Read out of `criterion-coverage.ts` at render time rather than typed, for the reason every other number
 * in this document is: a coverage claim that a person maintains by hand drifts from the code the first
 * time a criterion moves, and the drift is invisible -- both numbers look like numbers.
 *
 * It is a text count rather than an import on purpose. Importing the package would resolve through
 * `node_modules` to whichever checkout that symlink points at, which in a worktree is NOT this one -- the
 * defect that cost an hour on 2026-09-06. Reading the file beside us cannot do that.
 * @param root the repository root the file is read under
 */
function criteriaCounts(root = ROOT) {
  const file = path.join(root, "packages/judge/src/criterion-coverage.ts");
  if (!existsSync(file)) return null;
  const text = readFileSync(file, "utf8");
  const count = (status: string) => (text.match(new RegExp(`status: "${status}"`, "g")) ?? []).length;
  const assessed = count("assessed");
  const partial = count("partial");
  return assessed && partial ? { assessed, partial, reachable: count("reachable") } : null;
}
