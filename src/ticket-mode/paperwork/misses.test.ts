// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the check is pure over strings
/** HEY-375: every miss of a pull request's paperwork, one kind each, and the cases the ticket cites, cut from the bodies as they were at their review. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { standInTrackedListing } from "../../specs/region-paths.ts";
import { DEFAULT_KEYWORDS } from "../ticket-source/source.ts";
import { missEntries, missList } from "./list.ts";
import { type PaperworkFacts, paperworkOf } from "./misses.ts";

standInTrackedListing(() => "src/a.ts\n");

const BRANCH = "a11ign/hey-1-thing";
const FILE = ".acceptance/a11ign~hey-1-thing.md";
const ACCEPTANCE = "Acceptance:\n```bash\nnode --test src/a.test.ts\n```\n";
const COMPLETE = "Closes HEY-1\n\n## After merge: how and by whom\n\n- \"the check\"\n  - **Who:** an agent\n  - **How:** it reads the log\n";
const ticket = (...afterMerge: string[]) => ({ regionText: "## Region\n\n- `src/`\n", afterMerge: afterMerge.map((line) => ({ line, who: "an agent" })), keywords: DEFAULT_KEYWORDS });
const title = (text: string) => ({ path: "src/a.test.ts", text, plain: true });

const facts = (over: Partial<PaperworkFacts> = {}, acceptance = ACCEPTANCE): PaperworkFacts => ({
  body: COMPLETE, branch: BRANCH, author: "worker", tree: "app", changed: ["src/a.ts", FILE], added: [FILE], rootFiles: new Set(["package.json"]),
  ticket: ticket("the check"), titles: { base: [title("works")], head: [title("works")] }, owesAcceptance: true, read: () => acceptance, ...over,
});

const kindsOf = (over: Partial<PaperworkFacts> = {}, acceptance?: string) => paperworkOf(facts(over, acceptance)).misses.map(({ kind }) => kind);
const entriesOf = (over: Partial<PaperworkFacts>, acceptance?: string): string => missEntries(paperworkOf(facts(over, acceptance)).misses).join("\n");

test("a complete pull request has no miss", () => {
  assert.deepEqual(paperworkOf(facts()), { misses: [], unchecked: [] });
});

test("region: a changed path outside it needs an Outside-Region line, and a well-formed one clears it", () => {
  const changed = ["lib/b.ts", FILE];
  assert.match(entriesOf({ changed }), /lib\/b\.ts is outside the Region and no line says why\n {3}Add:\n {5}Outside-Region: lib\/b\.ts — <reason>/);
  assert.match(entriesOf({ changed, body: `${COMPLETE}\nOutside-Region: lib/b.ts - a hyphen` }), /ignored, an em dash and a reason are required/);
  assert.deepEqual(kindsOf({ changed, body: `${COMPLETE}\nOutside-Region: lib/b.ts — it moved` }), []);
});

test("region: with no Region anywhere nothing is outside it, and the answer says it was not checked", () => {
  const answer = paperworkOf(facts({ ticket: null }));
  assert.deepEqual(answer.misses, []);
  assert.deepEqual(answer.unchecked, ["no Region is declared, so no changed path was checked against one"]);
});

test("after-merge: an item without who or how, and a ticket line the body does not quote, are each a miss", () => {
  const nameless = COMPLETE.replace("  - **Who:** an agent\n", "");
  assert.match(entriesOf({ body: nameless }), /does not name both who runs it and how[\s\S]*\*\*Who:\*\* <who runs it>/);
  assert.match(entriesOf({ body: "Closes HEY-1" }), /the ticket's After-merge line "the check" is not quoted[\s\S]*- "the check"[\s\S]*- \*\*Who:\*\* an agent/);
  assert.deepEqual(kindsOf({ body: "## After merge\n\nWho: an agent. How: by hand.\n\n- \"the check\"\n- the rest\n" }), [], "who and how said once above the items cover each");
  assert.deepEqual(kindsOf({ body: "## After merge\n\nNone — nothing runs\n", ticket: ticket() }), []);
});

test("partial: a Partial: line with work left needs an After-merge section", () => {
  assert.deepEqual(kindsOf({ body: "Partial: step 1 of 2", ticket: ticket() }), ["partial"]);
  assert.deepEqual(kindsOf({ body: "Partial: <what remains>", ticket: ticket() }), []);
});

test("tests-removed: a gone title needs its count and reason, and each gone title is shown beside the line", () => {
  const titles = { base: [title("works"), title("also works")], head: [title("works")] };
  assert.match(entriesOf({ titles }), /gone: src\/a\.test\.ts: also works[\s\S]*Tests-removed: 1 -- <why>/);
  assert.deepEqual(kindsOf({ titles, body: `${COMPLETE}\nTests-removed: 2 -- wrong count` }), ["tests-removed"]);
  assert.deepEqual(kindsOf({ titles, body: `${COMPLETE}\nTests-removed: 1 -- merged into the first` }), []);
});

test("acceptance: no file, two sources, no command, and a command that does not parse are each a miss", () => {
  assert.match(entriesOf({ added: [] }), /the head adds no acceptance file; add \.acceptance\/a11ign~hey-1-thing\.md/);
  assert.match(entriesOf({ added: [FILE, ".acceptance/other.md"] }), /adds more than one acceptance file/);
  assert.match(entriesOf({}, "Notes only"), /no single `Acceptance:` section with a command/);
  assert.match(entriesOf({}, "Acceptance:\n```bash\necho 'open\n```\n"), /does not parse/);
  assert.match(entriesOf({}, "Acceptance:\n```bash\nnpm test &&\n```\n"), /does not parse/);
  assert.deepEqual(kindsOf({ added: [], owesAcceptance: false }), [], "a repository with no .acceptance/ folder owes none");
  assert.deepEqual(kindsOf({ added: [], author: "app/dependabot" }), []);
});

test("all five kinds come in one answer", () => {
  const every = { body: "Partial: step 1 of 2", changed: ["lib/b.ts"], added: [], titles: { base: [title("works")], head: [] } };
  assert.deepEqual(kindsOf(every), ["region", "after-merge", "partial", "tests-removed", "acceptance"]);
  assert.match(missList("u", missEntries(paperworkOf(facts(every)).misses)), /^u is missing 5 pieces of paperwork:\n1\. /);
});

const UNHEADED_RELEASE_BODY = "Closes A11-879\n\nLocal: typecheck, lint and the full `pnpm test` (after `pnpm run build`) pass.\n\n**After release (unchecked, needs a box):** the one-box smoke in `CLAUDE.md`, plus one capture without `frozenPage`, checking for `browseBufferRefreshed` in its diagnostics. Headed Edge's behaviour with `--app=about:blank` on this path is only known from frozen captures.\n";
const UNHEADED_CAPTURE_BODY = "Closes A11-915\n\n- **Not run on a real NVDA or Edge.** That includes the effect of `Page.enable` on the guard connection. The repository's after-release smoke and the ticket's After-merge check are still to do; this run captured nothing on the fleet.\n";
const PARTIAL_UNHEADED_BODY = "Refs A11-913\n\nPartial: step 1 of 2. Step 2 remains: NVDA's own answer proves browse mode after the dialog, arrow and typing probes.\nCloses: none — step 1 of 2 of A11-913; step 2's pull request closes it\n\n**Unchecked live:** no released worker holds this change. The repository's one-box smoke (A11-707) applies after release.\n";
const EMPTY_SECTION_BODY = "Refs A11-933\nPartial: step 1 of 2\nCloses: none — step 1 of 2 of A11-933; step 2's report pull request closes it\n\n- **Unchecked:** no real NVDA. The one-box smoke after the release (CLAUDE.md, A11-707) is part of step 2, before any capture.\n\n## After merge: how and by whom\n";

test("screenreader-worker #204, #208, #210 and #215 as they were at their review each miss their After-merge part", () => {
  assert.deepEqual(kindsOf({ body: UNHEADED_RELEASE_BODY, ticket: ticket("After release, the one-box smoke in `CLAUDE.md`, plus one capture without `frozenPage`") }), ["after-merge"]);
  assert.deepEqual(kindsOf({ body: UNHEADED_CAPTURE_BODY, ticket: ticket("On one test box by control's trial route: `:19027` and `:19002` are each captured twice") }), ["after-merge"]);
  assert.deepEqual(kindsOf({ body: PARTIAL_UNHEADED_BODY, ticket: ticket() }), ["partial"]);
  assert.deepEqual(kindsOf({ body: EMPTY_SECTION_BODY, ticket: ticket() }), ["after-merge"]);
});

test("atomaut #2759's missing paths are found, and a Region section with no readable path is a miss of its own", () => {
  const body = "## Region\n\n- `src/ticket-mode/`\n\nOutside-Region: src/mcp/a.ts — the tool names it\n";
  const answer = paperworkOf(facts({ ticket: null, body, changed: ["src/ticket-mode/a.ts", "src/mcp/a.ts", "src/lib/b.ts", "docs-only/c.ts"] }));
  assert.deepEqual(answer.misses.map(({ add }) => add), ["Outside-Region: src/lib/b.ts — <reason>", "Outside-Region: docs-only/c.ts — <reason>"]);
  const globbed = paperworkOf(facts({ ticket: null, body: "## Region\n\nNo ticket sets one, so this names it: `src/ticket-mode/*`.\n\nOutside-Region: AGENTS.md — names a moved file by path\n", changed: ["src/ticket-mode/a.ts"] }));
  assert.deepEqual(globbed.misses.map(({ add }) => add), ["src/ticket-mode/"]);
});

test("after-merge: a How label that introduces the items, as in 'How, once it is installed:', covers them", () => {
  const body = "## After merge: how and by whom\n\nWho: a verifier run. How, once an update has run:\n\n1. the count is above 0\n2. no error is listed\n";
  assert.deepEqual(kindsOf({ body, ticket: ticket() }), []);
  assert.deepEqual(kindsOf({ body: body.replace("Who: a verifier run. ", ""), ticket: ticket() }), ["after-merge", "after-merge"]);
});
