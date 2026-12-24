// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `main` is handed `run` and `git` seams, so nothing reaches GitHub or git
/**
 * `pr:open` refuses a machinery change with no `Flag:`, `Health-signals:` or `Revert:` line, and passes a whole one (a11ign#5100).
 * The canary those lines set up is tested in `machinery-canary.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { EXIT_NOTHING_SENT, machineryDeclarationProblems, machineryFilesIn, machineryRefusal, main } from "../pulls/pr-open.ts";

const ACCEPTANCE_FILE = ".acceptance/agent~x.md";
const WHOLE = ["Acceptance: node -e \"process.exit(0)\"", "Closes: none — a test", "Flag: claim-offer-order", "Health-signals: claims-refused, wakes-held", "Revert: turn the flag off, or revert this PR"].join("\n\n");

test("#5100 (4) `pr:open` REFUSES a machinery change with no flag, signal or revert line, naming each", () => {
  const diff = { ok: true as const, files: ["src/work-gate.ts", ACCEPTANCE_FILE] };
  const refused = machineryRefusal(diff, "Acceptance: true\n\nCloses: none — x");
  assert.ok(refused !== null);
  assert.match(refused, /src\/work-gate\.ts/);
  assert.match(refused, /`Flag: <name>` is missing/);
  assert.match(refused, /`Health-signals: .*` is missing/);
  assert.match(refused, /`Revert: <how it is undone>` is missing/);
  assert.match(refused, /Nothing was sent/);

  assert.equal(machineryRefusal(diff, WHOLE), null, "POSITIVE CONTROL: the same diff with the three lines goes on");
});

test("#5100 (4b) THE DECLARATION'S EDGES: `Flag: none` needs a reason, signals come from the standard list and at most three, tests and docs are not machinery", () => {
  assert.deepEqual(machineryDeclarationProblems(WHOLE), []);
  assert.deepEqual(machineryDeclarationProblems(WHOLE.replace("Flag: claim-offer-order", "Flag: none -- the old behaviour is the defect")), []);
  assert.match(machineryDeclarationProblems(WHOLE.replace("Flag: claim-offer-order", "Flag: none"))[0], /needs its reason/);
  assert.match(machineryDeclarationProblems(WHOLE.replace("claims-refused, wakes-held", "claims-refused, my-own-metric"))[0], /my-own-metric/);
  assert.match(machineryDeclarationProblems(WHOLE.replace("claims-refused, wakes-held", "claims-refused, wakes-held, blind-ticks, release-failures"))[0], /names 4/);

  assert.deepEqual(machineryFilesIn(["src/work-gate.test.ts", "docs/a.md", ".changeset/x.md", ".acceptance/a.md", "src/packaging/machinery-canary.test.ts"]), [], "tests, docs, changesets and acceptance records are not machinery");
  assert.deepEqual(machineryFilesIn(["src/work-gate/org-health.ts", "src/claim-offer.ts", "src/wake.ts", "src/pulls/arm-pr.ts", "src/release-pr.ts"]).length, 5);
  assert.deepEqual(machineryFilesIn(["src/org-health.ts", "src/pulls/pr-open.ts", "src/org-health-release-failed.test.ts", "src/pulls/pr-open.test.ts", "src/org-health-other.ts"]), ["src/org-health.ts", "src/pulls/pr-open.ts"],
    "the canary and its own enforcement are machinery (their tests are not, and a sibling that merely shares the prefix is not)");
  assert.deepEqual(machineryFilesIn(["src/lib/diff-base.ts"]), ["src/lib/diff-base.ts"], "the base the enforcement reads its diff against is part of it, though it lives outside pr-open.ts (HEY-131)");
  assert.match(String(machineryRefusal({ ok: true, files: ["src/org-health.ts"] }, "no lines at all")), /Flag:/, "a change to the canary itself opens with the three lines, as any machinery change does");
  assert.equal(machineryRefusal({ ok: true, files: ["docs/x.md", "src/board.ts"] }, "no lines at all"), null, "a change with no machinery in it is not asked");
  assert.equal(machineryRefusal({ ok: false, why: "git said: bad revision" }, "no lines at all"), null, "an unreadable diff is not a refusal");
});

/**
 * `main create` from a fixture whose diff is `files`, through the real `main` and its seams: what `pr:open` does, not what a helper does.
 * @param files the paths the diff changes
 * @param body the pull-request body `main` is given
 */
function open(files: string[], body: string) {
  const sent: string[][] = [];
  const err: string[] = [];
  const code = main(["create", "--head", "agent/x", "--body-file", "body.md", "--body", body], {
    run: (args: string[]) => { sent.push(args); },
    git: (args: string[]) => (args[0] === "diff" ? (args.includes("--diff-filter=A") ? ACCEPTANCE_FILE : files.join("\0")) : args.includes("--abbrev-ref") ? "agent/x" : "abc123"),
    readFile: () => body,
    prHead: () => ({ ref: "agent/x", oid: "abc123" }),
    runAcceptance: () => 0,
    runMutation: () => 0,
    owner: () => "ceo",
    out: () => {},
    err: (line: string) => { err.push(line); },
  } as any);
  return { code, sent, err: err.join("") };
}

test("#5100 (4c) THROUGH `main`: the machinery refusal is wired in, sends nothing, and is not raised for a diff with no machinery in it", () => {
  const refused = open(["src/work-gate.ts", ACCEPTANCE_FILE], "Acceptance: node -e \"process.exit(0)\"\n\nCloses: none — a test\n");
  assert.equal(refused.code, EXIT_NOTHING_SENT, refused.err);
  assert.match(refused.err, /touches the org's machinery/);
  assert.deepEqual(refused.sent, [], "nothing was sent to GitHub");

  const plain = open(["docs/readme-note.md", ACCEPTANCE_FILE], "Acceptance: node -e \"process.exit(0)\"\n\nCloses: none — a test\n");
  assert.doesNotMatch(plain.err, /touches the org's machinery/, "POSITIVE CONTROL: the same body for a docs change is not asked for a flag");
});
