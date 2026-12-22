/**
 * Split out of `src/board-document.ts` so every part stays within 500 lines (max-lines burndown, module 18 declarations).,Moved: DECISIONS, PAGE_CSS, STAGES, SUMMARY_WORDS, criteriaCounts, fleetAskSection, gateSource, numberWord, outsideUserSection, publishToDraftRelease, pushBlock, reconciliation, refuseIfTheWorldMoved, renameBackground, scalingArms, stampedForPublishing, summaryFor, throughputBackground. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import {
  readSetIsNotMain, ROOT, REPO, MILESTONE, issues, outOfRelease, unclassified,
  achievementsWhoseWorldMoved,
} from "./board-data.ts";
import { editionDay } from "./board-discussion.ts";
import { productHome, PRODUCT_HOME_SOURCE } from "@hey-proxie/toolchain/lib/product-home";
import { HOME_CHECKOUT } from "./project-config.ts";
import { rows } from "./plugins/rows.ts";

export const SUMMARY_WORDS = 120;

/**
 * THE DECISIONS ARE A LIST BECAUSE TWO SENTENCES COUNT THEM. The heading said "three decisions" and the
 * line under it said "These three do", both typed, above a table of three rows -- correct on the day and
 * held that way by nobody. `costsNothing` is here for the same reason: "two of them cost nothing to make"
 * is an editorial claim about WHICH rows, so the row carries it and the sentence counts it. See #284.
 */
// EXPORTED, not restated -- #284. `board-style.test.ts`'s "no count in the prose is typed" check used to
// hand-type the expected value beside a regex naming its sentence; the achievements/decisions/risks/stages
// counts were never added to that list because adding a fourth entry per edition is exactly the habit
// that let the first three drift silently. Reading these three lists' real `.length` at test time -- the
// same value `decisionsSection`/`fleetAskSection` read to render -- means a wrong count beside ANY of them fails without
// anyone having to name the sentence.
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

export const PAGE_CSS = `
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

/**
 * REFUSE, DO NOT WARN, and the reason is the render itself: this document is produced at 08:00
 * unattended. A warning in a log nobody reads is exactly how the false sentence would have shipped —
 * which it nearly did (#90), and was caught only because a person happened to re-read it.
 *
 * The refusal names the entry, its claim and what moved, so re-affirming is a ten-second act rather than
 * an investigation. `--allow-dirty-read-set` deliberately does NOT override it: that flag is about which
 * COPY of the read set is quoted, and this is about whether a quoted sentence still describes the world.
 */
export function refuseIfTheWorldMoved(achievements: any[]) {
  const cited = achievements.map((a) => a.issue).filter((n: any) => n !== undefined);
  if (!cited.length) return;
  // CLOSED-AT, not just CLOSED. The refusal is 'nobody has looked since it moved', so the moment it
  // moved is part of the question -- see `achievementsWhoseWorldMoved`.
  const issueState = Object.fromEntries(
    issues().map((i: any) => [String(i.number), { state: i.state, closedAt: i.closedAt ?? null }]));
  const moved = achievementsWhoseWorldMoved({ achievements, issueState });
  if (!moved.length) return;

  console.error(`REFUSING to render: ${moved.length} achievement(s) in docs/board/reported/ have `
    + "outlived what they were written against. Section 3 is the one part of this document no gate "
    + "computes, so it is also the one nothing re-checks -- and an entry that is true when written stays "
    + "in the file after it stops being true.\n");
  for (const { index, claim, why } of moved) {
    console.error(`  achievements[${index}]  ${claim}\n      ${why}\n`);
  }
  console.error("This does NOT say the claims are false -- it says nobody has looked since the world "
    + "moved. Re-affirm an entry with an `affirmed` field saying why it still stands, or retire it.");
  process.exit(1);
}

/** The hand-written executive summary for a given day, or null.
 *
 * NEVER ASSEMBLED FROM THE SECTIONS. A summary generated from the body is precisely what the chairman's
 * third rule forbids, and it would also be useless: the summary exists to say what the sections cannot,
 * which is what a reader should do about them today. So it is a file a person writes, and its absence
 * stops the edition rather than degrading it.
 */
/** @param day @param {string} [root] */
export function summaryFor(day: string, root: string = ROOT) {
  const file = path.join(root, "docs/board/summaries", `${day}.md`);
  if (!existsSync(file)) return null;
  const text = readFileSync(file, "utf8").trim();
  return text ? { text, words: text.split(/\s+/).filter(Boolean).length, file } : null;
}

export function outsideUserSection() {
  return [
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
  ].join("\n");
}

export function fleetAskSection(factSet: any) {
  const fh = factSet.fleetHours;
  // THE HEADING COMES FROM THE SAME SOURCE AS THE BODY, and the CLAIM comes before the caveats.
  //
  // It read "We are not asking for money" above a body recommending a purchase -- the headings test
  // passed a heading that negated its own section, because the two were written at different times from
  // different facts. Fixing that left a second fault the board caught: the section opened with two
  // paragraphs saying we cannot cost the fleet and have not established what a page should cost, and
  // only then reached the recommendation, under a second heading repeating the first. A reader met the
  // caveats before the claim.
  const scaling = scalingArms(factSet);
  const lines = [scaling
    ? "## We are asking for the five pre-approved machines, and the measurement that justifies it is in."
    : "## We are not asking for money, and the measurement that would justify asking is "
    + "scheduled.", ""];

  if (scaling) {
    const { ten, five, ratio } = scaling;
    lines.push(`**Twice the machines record a page in the same time each.** Ten take a median of `
      + `${ten.medianSeconds} seconds per page against ${five.medianSeconds} on five — `
      + `${(ten.medianSeconds - five.medianSeconds).toFixed(1)} seconds apart inside a spread of about `
      + `${Math.round((ten.iqrSeconds + five.iqrSeconds) / 2)}, unchanged at this sample size. They do `
      + `${ratio} times the work in the same hour.`);
    lines.push("");
    lines.push("**The outcome that would have argued against buying — each machine getting slower as "
      + "machines are added — did not occur.**");
  } else {
    lines.push("**The number that would decide it is how long one page takes to record with ten machines "
      + "against five.** Unchanged, and machines buy speed in proportion. Higher, and they do not — "
      + "which is what happened last time, on older hardware, where they competed for one disk.");
  }
  lines.push("");

  // The fleet-hours line is NOT in the body: the appendix table carries it with its source, and a
  // caveat about what we cannot yet measure does not belong above the thing we have measured.
  if (fh && fh.status !== "not instrumented") {
    lines.push(`**The capture machines consumed ${fh.total} on their most recent full run.** That counts `
      + "only time spent actively reading a page: not waiting between pages, setup, restarts or "
      + "electricity.");
    lines.push("");
  }
  lines.push("**A capture takes about a minute at median on our last sample**, and **we have not established "
    + "what it should cost on the current recording format** — the first of "
    + `${numberWord(STAGES.length).toLowerCase()} stages in a programme opened today, outside the release: `
    + "nothing in it delays September. The appendix lists them.");
  lines.push("");
  lines.push("**The architect's two findings are planned in; the appendix says what was done with each.**");
  lines.push("");
  // #1113: THE HOME IS READ, NOT WRITTEN. This line used to carry the domain as a LITERAL, and it was
  // the EIGHTH place the homepage was stated -- the only one outside `homepage-agreement.test.ts`'s
  // population, and the one the BOARD reads. The domain did not resolve, so the document told the
  // chairman the product had a home it did not have, and every guard was green.
  //
  // Editing the literal would have closed that on one day and rebuilt the trap for whoever changes the
  // value next -- which, with the transfer on the 15th and the domain unbought, is plausibly this week.
  const home = productHome(HOME_CHECKOUT);
  if (home === null) {
    throw new Error(`board-document: ${PRODUCT_HOME_SOURCE} states no \`homepage\`, so this document `
      + "cannot say where the product lives. REFUSING to render rather than inventing one or dropping the "
      + "sentence: a board document that quietly stops making a claim reads as the claim being withdrawn.");
  }
  lines.push(`**The product has a name and a home: a11ign, at ${home}**, and the board has decided it is `
    + "an all-in-one accessibility tool rather than a screen-reader one — so its parts are renamed "
    + "around that **before** publication. The appendix says what that costs.");
  return lines.join("\n");
}

/** The scaling measurement, read out of the recorded gate rather than restated.
 *
 * Returns null when no gate carries it, and the section then says the number is missing -- which is the
 * honest state and was the TRUE state until the re-run landed. What must never happen is the section
 * saying it is missing while the record holds it.
 */
function scalingArms(factSet: any) {
  const gate = (factSet.gates ?? []).find((g: any) => /medianSeconds/.test(g.output ?? ""));
  if (!gate) return null;
  const arm = (name: string) => {
    const line = (gate.output.split("\n").find((outputLine: string) => outputLine.trim().startsWith(name)) ?? "");
    const json = line.slice(line.indexOf("{"));
    try { return JSON.parse(json); } catch { return null; }
  };
  const ten = arm("arm-ten");
  const five = arm("arm-five");
  if (!ten || !five) return null;
  const wall = /ten boxes (\d+)s,\s*five boxes (\d+)s/.exec(gate.output);
  const ratio = wall ? (Number(wall[2]) / Number(wall[1])).toFixed(2) : null;
  return ratio ? { ten, five, ratio } : null;
}

/** Why re-reading the library is expensive, and the programme opened for it. */
export function throughputBackground(lines: string[]) {
  renameBackground(lines);
  pushBlock(lines, "### The architect's two findings, and what was done with each.");
  pushBlock(lines, "**Our development copies read one another's build output rather than their own**, because they "
    + "share one dependency folder between them — so building in your own copy changes nothing the tools "
    + "see, which cost an engineer an hour convinced a component was broken when it was faithfully using "
    + "two-hour-old code. The fix is a different dependency tool that gives each copy its own; it is "
    + "**scheduled for after publication**, because that tool sits on the publishing path and changing it "
    + "a fortnight before the one irreversible step is the wrong order.");
  pushBlock(lines, "**What accumulates on the single machine we run everything from is now measured rather than "
    + "guessed at** — thirty-six working copies, 4.4 gigabytes of them, a gigabyte of Python "
    + "environments, and a 417-megabyte local copy of the test library. **Each now gets a rule or a "
    + "recorded decision that it needs none**, rather than a clear-out that decays: the one accumulator "
    + "that was given a rule today is the one that stopped growing.");
  pushBlock(lines, "### Why re-reading every test page is expensive, and the programme opened for it.");
  pushBlock(lines, "The tool learns from several thousand recordings of a screen reader reading web pages. "
    + "Changing anything that alters what those recordings contain means making them all again, which "
    + "costs hours of machine time — and that is why a list of improvements sits deferred. The "
    + `${numberWord(STAGES.length).toLowerCase()} stages are: ${STAGES.join("; ")}.`);
  pushBlock(lines, "### Why the capacity measure is not instrumented yet, and what the first design got wrong.");
  pushBlock(lines, "The measure is the gap between a session finishing a piece of work and being given the next. "
    + "The first design keyed it on who a row was assigned to — and **every session in this project "
    + "operates as the same account**, of which there are two assignable and nine sessions. It could "
    + "have recorded *assigned* and never *which*, accruing a week of data that could not answer the "
    + "question it was collected for. It now keys on a per-session label instead, which carries "
    + "attribution and timing in one mechanism.");
  pushBlock(lines, "**One thing that will distort the first week, recorded now so it cannot be read as progress:** "
    + "the rule for taking the next piece of work changed today, from taking it after reporting to "
    + "taking it before. The measured gap becomes structurally smaller from that moment. A first week "
    + "spanning the change will show an improvement that is a definition change rather than anyone "
    + "waiting less.");
  pushBlock(lines, "**WITHDRAWN: a figure this board was given yesterday.** Yesterday's edition said our own "
    + "documentation claimed 12.4 seconds to record a page while measurement showed 48.7 — a fourfold "
    + "gap presented as the thing to explain. **Checked on 6 September against everything on disk, it "
    + "cannot be derived.** No document in the project produces 48.7, and the 12.4 comes from three "
    + "retired machines under an older recording format, measured as a median where the other number is "
    + "a rate. Three different things compared as one ratio. There is no fourfold gap, and the stage that "
    + "was to explain it is now the stage that establishes what a page should cost.");
  pushBlock(lines, "**What the same check did establish, on the sample it could read:** the four costliest steps "
    + "in recording a page are all the screen reader answering, and everything our own software controls "
    + "sums to under two and a half seconds. If that holds on the current machines, faster software is "
    + "not the lever.");
  pushBlock(lines, "**One figure to discard if the board has heard it: twelve format changes in thirty-two days "
    + "is not twelve re-readings of the library.** Five of those versions produced almost no recordings "
    + "at all, and grouping changes together is already done deliberately. We are measuring the true "
    + "rate and expect it several times lower.");
}

/** Small counts read as words in prose; the number still comes from the data. Exported so
 * `board-style.test.ts` renders the SAME word a real count produces, rather than re-deriving the mapping.
 */
export function numberWord(n: number) {
  return ["zero", "one", "Two", "Three", "Four", "Five", "Six", "Seven"][n] ?? String(n);
}

/** What the rename costs, and why the naming rule is more than a coat of paint. */
function renameBackground(lines: string[]) {
  const counts = criteriaCounts();
  if (counts) {
    pushBlock(lines, "### What the tool claims about how many accessibility rules, and the one it withdrew.");
    pushBlock(lines, `Counted from the source rather than maintained by hand: **${counts.assessed} rules it `
      + `assesses**, **${counts.partial} it assesses in part**, and **${counts.reachable} it could reach `
      + "and does not yet.**");
    // THE CLAIM IS GONE RATHER THAN RE-DERIVED. It read "None of those numbers moved today" beside three
    // numbers computed from the source -- and one HAD moved (yesterday's edition said 13/9/6 against
    // today's 12/10/6, #251's 4.1.3 partial). Prose asserting a diff nobody computed is the failure this
    // document exists to prevent, and the honest fix is to stop asserting it: nothing records yesterday's
    // counts, so the day's diff cannot be derived here without inventing the comparison.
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

  pushBlock(lines, "### Commit authorship, disclosed rather than listed as a risk.");
  pushBlock(lines, "An automated test overwrote our identity settings, so some saved changes carry the wrong "
    + "author's name — the count and its window are in the table above. **The settings are fixed; the "
    + "record is not**, and we leave it rather than rewrite history other people are building on. It is "
    + "here rather than among the risks because it changes no decision: it is disclosed so that nobody "
    + "discovers it and wonders what else was not mentioned.");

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

/** Adds one block of Markdown and the blank line the document keeps after it. */
/** @param lines @param {string} text */
function pushBlock(lines: string[], text: string) {
  lines.push(text);
  lines.push("");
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

/** Why the open-items total exceeds the blocker count, in buckets that add up on the page.
 *
 * #290 is the case that forced it: real work, deliberately outside the release, so the total counted it
 * and the blocker figure could not. Neither number was wrong and the page could not say why they differed.
 *
 * EVERY BUCKET IS COUNTED ON ITS OWN TERMS, and `later` is the one that matters. Written first as
 * `length - onRelease - out - none` it made the printed sum a TAUTOLOGY: it added up because it was
 * defined to, so it could never fail, verified nothing, and looked exactly like a check. Counting it
 * independently means the four can genuinely disagree -- and the sentence says so when they do, rather
 * than printing a total that hides it.
 */
export function reconciliation(factSet: any) {
  const onRelease = factSet.open.filter((i: any) => i.milestone?.title === MILESTONE).length;
  const out = outOfRelease(factSet.open).length;
  const none = unclassified(factSet.open).length;
  const later = factSet.open.filter((i: any) => i.milestone && i.milestone.title !== MILESTONE
    && !outOfRelease([i]).length).length;
  const sum = onRelease + later + out + none;
  const unclassifiedClause = none === 0
    ? ", and none are unclassified"
    : `, and ${none} carr${none === 1 ? "ies" : "y"} neither a milestone nor that label, which the rule `
      + "does not allow — they are counted here and in no milestone figure";
  const disagreement = sum === factSet.open.length ? ""
    : `, which does NOT equal the ${factSet.open.length} above — a row is being counted twice or not at all, `
      + "and this figure should not be relied on until that is explained";
  return `It reconciles with the figure above: ${onRelease} block this release, ${later} sit on a later `
    + `milestone, ${out} ${out === 1 ? "is" : "are"} deliberately out of the release`
    + `${unclassifiedClause}. ${onRelease} + ${later} + ${out} + ${none} = ${sum}${disagreement}`;
}

/** Where the most recent gate result came from, and what it said, in the gate's own words.
 *
 * Extracted so `sourceTable` builds a table rather than also composing prose about verdicts -- the same
 * split as `reconciliation`, and for the same reason it kept tripping the complexity limit.
 * @param gate @param {string | null} captureAge @param {any} worst
 */
export function gateSource(gate: any, captureAge: string | null, worst: any) {
  // Pulled from the gate's OWN printed line, never retyped -- issue #128. `rules:real-pages` prints its
  // own capture spread, and this is the one place a human used to have to copy it by hand into the
  // report; now it either quotes what the gate said or says nothing, never a stale guess.
  const spread = captureAge ? `; the gate's own capture spread: ${captureAge}` : "";
  // THE SENTENCE THE GATE PRINTED, not a word this document chose. The rule is printed with the verdict
  // every time -- a status word whose derivation is not on the page is an opinion wearing a
  // measurement's clothes, and that applies hardest to a verdict.
  const said = worst ? `; the gate's own words: "${worst.line}"` : "; the gate printed no verdict line";
  // A FAIL NOBODY HAS EXPLAINED IS NOT THE SAME AS ONE THAT IS UNDERSTOOD. Whether a failing check blocks
  // anything is a JUDGEMENT, not derivable from the output, so it is authored on the entry as `note`.
  // Absent, this says so -- rather than letting a bare FAIL frighten a reader, or an omission reassure one.
  const meaning = !worst || worst.verdict === "PASS" ? ""
    : gate.note ? `**What it means:** ${gate.note}`
      : "**No explanation has been recorded for this result**, so this document cannot say whether it "
        + "blocks anything.";
  // THE MEANING LEADS, and this is not a style choice. `orchestrator`, who ran the gate: "please do not
  // let the document compress FAIL and 0 asserted into one word. They are the two halves of the claim and
  // the second is the one that means anything to a reader." A verdict at the head of a long paragraph
  // whose qualification arrives four clauses later IS that compression, so the qualification goes first
  // and the provenance follows it.
  return (meaning ? `${meaning} ` : "")
    + `Run by the engineer who owns the machines at ${gate.at}, output recorded word for word`
    + spread + said;
}

/**
 * THE SAME REFUSAL AS THE GITHUB EDITION, for every copy that reaches the board. A published document is
 * harder to retract than a comment, so the read set must be `main`'s or nothing is published.
 * @param md @param {{ allowDirty: boolean }} opts
 * @returns the document, stamped with the fact when a read set that is not `main`'s was allowed
 */
export function stampedForPublishing(md: string, { allowDirty }: { allowDirty: boolean; }): string {
  const dirt = readSetIsNotMain();
  if (dirt && !allowDirty) {
    console.error("REFUSING to render: the files this document reads out of the working tree are not "
      + "`main`'s, so the edition would carry something nobody has reviewed.\n\n" + dirt
      + "\n\nNothing was written. Commit and merge the read set, or pass --allow-dirty-read-set, which "
      + "renders and stamps the document with the fact.");
    process.exit(3);
  }
  return dirt
    ? md + "\n\n---\n\n*Rendered with `--allow-dirty-read-set`: the files this edition reads out of the "
      + "working tree are not `main`'s, so the gate line and the fleet-hours line may quote something "
      + "unreviewed. Stated here rather than left for a reader to discover.*"
    : md;
}

/**
 * Deliver the PDF as an asset on a DRAFT GitHub Release, which is one click from the Releases tab.
 *
 * A draft release was chosen over attaching to the report issue because GitHub's API cannot attach a file
 * to an issue comment at all -- that is a web-UI drag-and-drop, so a daily automated attachment is
 * impossible, not merely awkward.
 *
 * THE TAG IS NAMESPACED `board/<date>` AND THE RELEASE STAYS A DRAFT, both deliberately. A draft creates
 * no git tag until it is published, so nothing here can be mistaken for a product version or picked up by
 * the changesets machinery -- which matters in a repo whose first npm publish has not happened yet and
 * whose release workflow reads tags.
 */
export function publishToDraftRelease(pdf: string) {
  const tag = `board/${editionDay()}`;
  const title = `Board report — ${editionDay()}`;
  const notes = "The daily board document. Generated from GitHub and git; every figure carries its "
    + "source, and anything unmeasured says so rather than being estimated. The GitHub issue edition is "
    + "the data trail.";
  // The code host's own runner, its stderr kept to the failure's message (it was piped, never let through to the unit's).
  const run = rows().runnerWith({ echo: false });
  const exists = rows().draftReleaseOf({ repo: REPO, tag, run });

  if (!exists) {
    rows().createDraftRelease({ repo: REPO, tag, file: pdf, title, notes, run });
  } else if (exists.isDraft) {
    rows().uploadReleaseAsset({ repo: REPO, tag, file: pdf, run });
  } else {
    // REFUSE rather than overwrite. A published release is visible to everyone with the repository; a
    // re-render replacing its asset would change what somebody has already been sent, silently.
    console.error(`REFUSING to replace assets on ${tag}: it is PUBLISHED, not a draft. A re-render would `
      + "change a document somebody has already been given. Render with --out and deliver by hand, or "
      + "cut a new tag.");
    process.exitCode = 4;
    return;
  }
  process.stdout.write(`https://github.com/${REPO}/releases/tag/${encodeURIComponent(tag)} (draft)\n`);
}
