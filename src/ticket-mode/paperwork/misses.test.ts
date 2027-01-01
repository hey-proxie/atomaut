/** HEY-375: every miss of a pull request's paperwork, one kind each, and the cases the ticket cites, cut from the bodies as they were at their review. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_KEYWORDS } from "../../plugins/contracts/tracker-records.ts";
import { standInTrackedListing } from "../../specs/region-paths.ts";
import { missEntries, missList } from "./list.ts";
import { paperworkOf } from "./misses.ts";
import type { Miss, PaperworkFacts } from "./misses.types.ts";

standInTrackedListing(() => "src/a.ts\n");

const ROBOT = "\u{1F916}";
const BRANCH = "a11ign/hey-1-thing";
const FILE = ".acceptance/a11ign~hey-1-thing.md";
const ACCEPTANCE = "Acceptance:\n```bash\nnode --test src/a.test.ts\n```\n";
const COMPLETE = "Closes HEY-1\n\n## After merge: how and by whom\n\n- \"the check\"\n  - **Who:** an agent\n  - **How:** it reads the log\n";
const ticket = (...afterMerge: string[]) => ({ regionText: "## Region\n\n- `src/`\n", afterMerge: afterMerge.map((line) => ({ line, who: "an agent" })), keywords: DEFAULT_KEYWORDS });
const NONE: ReadonlyMap<string, string> = new Map();
const title = (text: string) => ({ path: "src/a.test.ts", text, plain: true });

const facts = (over: Partial<PaperworkFacts> = {}, acceptance = ACCEPTANCE): PaperworkFacts => ({
  body: COMPLETE, branch: BRANCH, author: "worker", tree: "app", changed: ["src/a.ts", FILE], added: [FILE], root: { rootFiles: new Set(["package.json"]), rootDirs: ["src", "lib"] }, headFiles: new Set(["src/a.test.ts"]),
  ticket: ticket("the check"), titles: { written: NONE, base: [title("works")], head: [title("works")] }, owesAcceptance: true, read: () => acceptance, ...over,
});

const kindsOf = (over: Partial<PaperworkFacts> = {}) => paperworkOf(facts(over)).misses.map(({ kind }) => kind);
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

/** The misses of a change to `src/a.ts` in a repository whose name has dots, with `entry` as the pull request's own Region. */
const kindsInSite = (entry: string) => kindsOf({ tree: "a11ign.github.io", ticket: null, body: `Closes: none -- a check\n\n## Region\n\n- \`${entry}\`\n`, changed: ["src/a.ts"] });

test("region: a repository whose name has dots has its own Region read, and another repository's entry covers nothing", () => {
  assert.deepEqual(kindsInSite("src/"), []);
  assert.deepEqual(kindsInSite("src/a.ts"), []);
  assert.deepEqual(kindsInSite("a11ign.github.io:src/"), []);
  assert.deepEqual(kindsInSite("other.github.io:src/"), ["region"]);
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
  const titles = { written: NONE, base: [title("works"), title("also works")], head: [title("works")] };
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

test("HEY-527: a step's paths cover their repository's tree alone, and the miss of another file names the step", () => {
  const stepped = { ...ticket(), regionText: "## Region\n\n- `control:CLAUDE.md`\n- `control:src/`\n", stepPaths: { "1": ["control:CLAUDE.md"], "2": ["control:src/"] } };
  const body = "Partial: step 2 of 3\n\n## After merge\n\nNone — nothing runs\n";
  const outside = (tree: string, changed: string[]) => paperworkOf(facts({ ticket: stepped, body, tree, changed })).misses.map(({ what }) => what);
  assert.deepEqual(outside("control", ["src/a.ts", "CLAUDE.md"]), ["CLAUDE.md is outside the Region (step 2's paths in the plan) and no line says why"]);
  assert.deepEqual(outside("other", ["src/a.ts"]), ["src/a.ts is outside the Region (step 2's paths in the plan) and no line says why"]);
});

/** The command of atomaut #2883's acceptance file at 45cbb63f, as it was (HEY-433). */
const COMMAND_2883 = "A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/lib/versions/tool-version.test.ts src/lib/versions/tool-version-in-version-folder.test.ts src/packaging/host-project/standalone-roots.test.ts src/packaging/row-claim/row-claim-stale-rule-installed.test.ts src/packaging/ratchets/test-spawns-ratchet.test.ts";
const ABSENT_2883 = "src/lib/versions/tool-version.test.ts";
const NAMED_2883 = COMMAND_2883.split(" ").filter((word) => word.endsWith(".test.ts"));

const block = (...commands: string[]): string => `Acceptance:\n\`\`\`bash\n${commands.join("\n")}\n\`\`\`\n`;
const named = ({ kind, what }: Miss): string => `${kind}: ${/names (\S+), which is not in the tree at the head$/.exec(what)?.[1] ?? what}`;
const absentOf = (files: readonly string[], ...commands: string[]): string[] => {
  const headFiles = new Set(files);
  const root = { rootFiles: new Set<string>(), rootDirs: ["src", "ui"] };
  const given = facts({ headFiles, root }, block(...commands));
  const { misses } = paperworkOf(given);
  return misses.map((miss) => named(miss));
};

test("HEY-433: a command naming a test file that is not at the head is a miss that names the path", () => {
  const headFiles = new Set(NAMED_2883.filter((path) => path !== ABSENT_2883));
  const { misses } = paperworkOf(facts({ headFiles }, block(COMMAND_2883)));
  assert.deepEqual(misses, [{
    kind: "acceptance",
    what: `${FILE}: the acceptance command names ${ABSENT_2883}, which is not in the tree at the head`,
    add: `<the path of a test file that is there, or commit ${ABSENT_2883}>`,
  }]);
});

test("HEY-433: each absent path is one miss, however often it is named", () => {
  assert.deepEqual(absentOf([], "node --test src/b.test.tsx src/a.test.ts", "node --test ./src/b.test.tsx"), ["acceptance: src/b.test.tsx", "acceptance: src/a.test.ts"]);
});

test("HEY-433: a command whose test files are all at the head has no miss", () => {
  assert.equal(NAMED_2883.length, 5);
  assert.deepEqual(absentOf(NAMED_2883, COMMAND_2883), []);
});

test("HEY-433: a glob, a variable, a leading slash, a `..` and a file that is no test are left alone", () => {
  for (const command of ["node --test src/*.test.ts", 'node --test "$DIR/a.test.ts" ${DIR}/b.test.ts', "node --test /tmp/a.test.ts ~/b.test.ts", "node --test src/../x/a.test.ts", "node src/a.ts src/a.spec.ts # src/a.test.ts"]) {
    assert.deepEqual(absentOf([], command), [], command);
  }
});

test("HEY-433: no path after a `cd` is judged, in that command or a later one, and one before it is", () => {
  for (const commands of [["cd ui && node --test src/a.test.ts"], ["cd ui", "node --test src/a.test.ts"], ["(cd ui; node --test src/a.test.ts)"], ["bash -c 'cd ui && node --test src/a.test.ts'"], ["pushd ui", "node --test src/a.test.ts"]]) {
    assert.deepEqual(absentOf([], ...commands), [], commands.join(" / "));
  }
  assert.deepEqual(absentOf([], "node --test src/a.test.ts && cd ui && node --test src/b.test.ts"), ["acceptance: src/a.test.ts"]);
});

test("HEY-433: a path that another folder is the base of is left alone, and one in the next command is not", () => {
  for (const command of ["pnpm --dir ui exec rstest run src/a.test.tsx", "pnpm ui:test src/a.test.tsx", "npm --prefix=ui test src/a.test.tsx", "pnpm --dir ui exec rstest run -t 'one|two' src/a.test.tsx", "pnpm --dir ui exec rstest run 2>&1 src/a.test.tsx",
    "pnpm -F ui test src/a.test.tsx", "npm test -w ui -- src/a.test.tsx", "npm test --workspace=ui -- src/a.test.tsx", "yarn workspace ui test src/a.test.tsx", "env --chdir=ui npx rstest run src/a.test.tsx",
    "npx rstest run --config ui/rstest.config.ts src/a.test.tsx", "pnpm --dir ui exec rstest run -t 'one | two' src/a.test.tsx", 'pnpm --dir ui exec rstest run -t "a; b" src/a.test.tsx']) {
    assert.deepEqual(absentOf([], command), [], command);
    assert.deepEqual(absentOf([], `${command} && node --test src/b.test.ts`), ["acceptance: src/b.test.ts"], command);
  }
});

test("HEY-433: a path joined to an operator or a closing parenthesis is read", () => {
  for (const command of ["node --test src/a.test.ts; echo", "node --test src/a.test.ts|tee log", "(node --test src/a.test.ts)", "bash -c 'node --test src/a.test.ts;\necho'", "bash -c 'echo a; node --test src/a.test.ts; echo'", "npx rstest run --config scripts/rstest/rstest.config.ts src/a.test.ts"]) {
    assert.deepEqual(absentOf([], command), ["acceptance: src/a.test.ts"], command);
  }
});

test("HEY-689: a missing title its file still holds is listed for the worker as still written, and counted with the gone ones", () => {
  const titles = { base: [title("kept"), title("dropped"), title("works")], head: [title("works")], written: new Map([["src/a.test.ts", `other("kept", f);\ntest("works", f);\n`]]) };
  const entries = entriesOf({ titles });
  assert.match(entries, /^ *still written: src\/a\.test\.ts: kept$/m);
  assert.match(entries, /^ *gone: src\/a\.test\.ts: dropped$/m);
  assert.doesNotMatch(entries, /gone: src\/a\.test\.ts: kept/);
  assert.match(entries, /Tests-removed: 2 -- <why>/);
  assert.deepEqual(kindsOf({ titles, body: `${COMPLETE}\nTests-removed: 2 -- one runs through a helper\n` }), []);
});

test("all five kinds come in one answer", () => {
  const every = { body: "Partial: step 1 of 2", changed: ["lib/b.ts"], added: [], titles: { written: NONE, base: [title("works")], head: [] } };
  assert.deepEqual(kindsOf(every), ["region", "after-merge", "partial", "tests-removed", "acceptance"]);
  const misses = paperworkOf(facts(every)).misses;
  assert.match(missList("u", missEntries(misses)), /^u is missing 5 pieces of paperwork:\n1\. /);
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

/** The one line #2785's body declared its Region on, as it was (HEY-393). */
const LINE_2785 = "No ticket sets one, so this names it: `src/checkout/`, `plugins/linear/`, `src/ticket-mode/reliability/`, `src/install/migration/`.";
const own = (region: string, changed: string[]) => facts({ ticket: null, body: `${COMPLETE}\n## Region\n\n${region}\n`, changed });
const regionWords = (region: string, changed: string[]): string[] => paperworkOf(own(region, changed)).misses.map(({ what }) => what);

test("HEY-393: all four folders of #2785's one-line Region are declared", () => {
  assert.deepEqual(regionWords(LINE_2785, ["src/checkout/fresh-fetch.ts", "plugins/linear/a.ts", "src/ticket-mode/reliability/a.ts", "src/install/migration/migrate-host.test.ts"]), []);
});

test("HEY-393: a path named nowhere is still a miss, worded as before", () => {
  assert.deepEqual(regionWords(LINE_2785, ["src/other/a.ts"]), ["src/other/a.ts is outside the Region and no line says why"]);
});

test("HEY-393: a folder under a negative lead-in declares nothing, and neither does what follows it on the line", () => {
  for (const line of ["Not touched: `docs/`", "**Not touched:** the UI, `docs/`", "Everything except: `lib/`, `docs/`", "- Never: `docs/`."]) {
    assert.equal(regionWords(`\`src/\`\n${line}`, ["docs/a.md"]).length, 1, line);
  }
  assert.deepEqual(regionWords("`docs/`, never: `lib/`", ["docs/a.md"]), [], "what stands before it on the line is declared");
});

test("HEY-393: a folder whose name holds `and` or `or` is read whole", () => {
  assert.deepEqual(regionWords("`src/body-and-region-checks/` and `src/this-or-that/`", ["src/body-and-region-checks/a.ts", "src/this-or-that/a.ts"]), []);
});

test("HEY-393: prose beside a folder declares nothing, and the miss of a file under it quotes the words", () => {
  assert.deepEqual(regionWords("`src/a/`, `scripts/` for the helper", ["scripts/x.ts"]), [
    "scripts/x.ts is outside the Region and no line says why; the Region's words \"`scripts/` for the helper\" could not be read as a path; write the path alone on its line",
  ]);
  assert.deepEqual(regionWords("`src/a/`, the code in `lib/deep/`", ["lib/deep/x.ts"]), [
    "lib/deep/x.ts is outside the Region and no line says why; the Region's words \"the code in `lib/deep/`\" could not be read as a path; write the path alone on its line",
  ]);
});

test("HEY-393: a Region that names no readable path quotes each item that was not read", () => {
  assert.deepEqual(regionWords("the helper in `scripts/`, the page under `ui/src/`", ["scripts/x.ts"]), [
    "the `## Region` section names no path that can be read; the Region's words \"the helper in `scripts/`\", \"the page under `ui/src/`\" could not be read as a path; write the path alone on its line",
  ]);
});

test("HEY-393: `and/or` between two folders still separates them", () => {
  assert.deepEqual(regionWords("`lib/` and/or `docs/`", ["lib/a.ts", "docs/a.md"]), []);
});

test("HEY-393: more negative lead-ins declare nothing, and the miss does not ask to declare an excluded path as it stands", () => {
  for (const lead of ["Out of scope", "Unchanged", "Untouched", "Excluded", "Don't touch", "This doesn’t change"]) {
    assert.deepEqual(regionWords(`\`src/\`\n${lead}: \`docs/\``, ["docs/a.md"]), [
      `docs/a.md is outside the Region and no line says why; the Region's words "${lead}: \`docs/\`" were not read, since they say no; if the path is this work's, write it alone on its line`,
    ], lead);
  }
});

/** The body of a11ign/announcement-emulator #308 as it was first opened (HEY-393): two files of a repository whose folders the board's project lacks. */
const BODY_308 = `Closes: none -- found by the owner on 2026-12-25: a full pass of the development loop stood still in its build.

**The cause.** \`middleware/bundle/build.sh\` downloaded with a plain \`curl -fsSL\`. On a poor network one connection to GitHub froze after it was made. curl has no limit of its own, so the build waited more than five minutes at no load, holding 8 cores and 10 GB of the host's budget, until it was stopped by hand.

**The fix.** Both downloads go through one function: a connection that gives less than 1 KB a second for 20 s is dropped and made again, up to 8 times. git's fetches in the build have the same 20 s limit; they are not retried, so the build then ends with git's error instead of hanging. The Chromium sources are written to a file before they are decoded, since a retry into a pipe would give the first part twice.

**Unchanged:** what is downloaded, and the refusal of a Python that is not the pinned build.

**Checked:** a test runs the function against a server that never answers its first connection: the second one brings the file. With the limit taken out, the test fails. \`test_bundle.py\` passes (73). The build itself was not run with this change here; CI builds the bundle.

no-release: a build script; the bundle holds the same files.

## Region

No ticket sets one, so this names it:

- \`middleware/bundle/build.sh\`
- \`middleware/bundle/test_bundle.py\`

${ROBOT} Generated with [Claude Code](https://claude.com/claude-code)
`;

test("HEY-393: the two files a11ign/announcement-emulator #308 listed are read by the root folders of its own tree", () => {
  const changed = [".acceptance/fix~build-download-limits.md", "middleware/bundle/build.sh", "middleware/bundle/test_bundle.py", "middleware/other.sh"];
  const answer = paperworkOf(facts({ ticket: null, body: BODY_308, changed, root: { rootFiles: new Set(), rootDirs: [".acceptance", "middleware"] } }));
  assert.deepEqual(answer.misses.filter(({ kind }) => kind === "region").map(({ what }) => what), ["middleware/other.sh is outside the Region and no line says why"]);
});

test("HEY-462: the region miss's add line, its reason filled in, clears the miss, for a plain path and one in backticks", () => {
  assertAddClears("lib/b.ts", "Outside-Region: lib/b.ts — <reason>");
  assertAddClears("lib/My File.ts", "Outside-Region: `lib/My File.ts` — <reason>");
});

function assertAddClears(file: string, add: string): void {
  const changed = [file, FILE];
  const [miss] = paperworkOf(facts({ changed })).misses;
  assert.equal(miss.add, add);
  assert.deepEqual(kindsOf({ changed, body: `${COMPLETE}\n${add.replace("<reason>", "it moved")}` }), []);
}