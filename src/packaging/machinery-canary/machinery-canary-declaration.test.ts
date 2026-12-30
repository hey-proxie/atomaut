/**
 * `pr:open` refuses a machinery change with no `Flag:`, `Health-signals:` or `Revert:` line, and passes a whole one (a11ign#5100).
 * The canary those lines set up is tested in `machinery-canary.test.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { EXIT_NOTHING_SENT, machineryDeclarationProblems, machineryFilesIn, machineryRefusal, main } from "../../pulls/pr-open.ts";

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

  assert.deepEqual(machineryFilesIn(["src/work-gate.test.ts", "docs/a.md", ".changeset/x.md", ".acceptance/a.md", "src/packaging/machinery-canary/machinery-canary.test.ts"]), [], "tests, docs, changesets and acceptance records are not machinery");
  assert.deepEqual(machineryFilesIn(["src/work-gate/org-health.ts", "src/claim-offer.ts", "src/pulls/arm-pr.ts", "src/release-pr.ts"]).length, 4);
  assert.deepEqual(machineryFilesIn(["src/org-health/org-health.ts", "src/pulls/pr-open.ts", "src/packaging/org-health/org-health-release-failed.test.ts", "src/pulls/pr-open.test.ts", "src/org-health-other.ts"]), ["src/org-health/org-health.ts", "src/pulls/pr-open.ts"],
    "the canary and its own enforcement are machinery (their tests are not, and a sibling that merely shares the prefix is not)");
  assert.deepEqual(machineryFilesIn(["src/host/host-config.ts", "src/host-config/unit-templates.ts"]).length, 2, "the host settings and their parts");
  assert.deepEqual(machineryFilesIn(["src/pulls/pr-open/checks-before-send.ts"]).length, 1, "the enforcement's own checks, split out of pr-open.ts");
  assert.deepEqual(machineryFilesIn(["src/pulls/merge-queue/refusal.ts", "src/pr-hold/take-hold.ts"]).length, 2, "the parts of the merge queue and of the hold command are as much arming as the files they came from");
  assert.deepEqual(machineryFilesIn(["src/pulls/pr-state/pr-armed-state.ts", "src/pulls/pr-state/pr-hold-state.ts"]).length, 2, "the armed and held states are arming, in their folder as before it");
  assert.deepEqual(machineryFilesIn(["src/lib/git/diff-base.ts"]), ["src/lib/git/diff-base.ts"], "the base the enforcement reads its diff against is part of it, though it lives outside pr-open.ts (HEY-131)");
  assert.deepEqual(machineryFilesIn(["src/row-claim/row-claim-program.ts", "src/update-tool/update-tool-program.ts"]).length, 2, "the bodies of the claim and of the update are as much machinery as their starts");
  assert.deepEqual(machineryFilesIn(["src/org-health/org-watch.ts"]), [], "the watch moved beside the canary is not the canary");
  assert.deepEqual(machineryFilesIn(["src/update-tool/held-move.ts"]), ["src/update-tool/held-move.ts"], "the parts of the update are the update");
  assert.match(String(machineryRefusal({ ok: true, files: ["src/org-health/org-health.ts"] }, "no lines at all")), /Flag:/, "a change to the canary itself opens with the three lines, as any machinery change does");
  assert.equal(machineryRefusal({ ok: true, files: ["docs/x.md", "src/board.ts"] }, "no lines at all"), null, "a change with no machinery in it is not asked");
  assert.equal(machineryRefusal({ ok: false, why: "git said: bad revision" }, "no lines at all"), null, "an unreadable diff is not a refusal");
});

const BODY = "Acceptance: node -e \"process.exit(0)\"\n\nCloses: none — a test\n";

/**
 * `main create` from a fixture whose diff is `files`, through the real `main` and its seams: what `pr:open` does, not what a helper does.
 * @param files the paths the diff changes
 */
function open(files: string[]) {
  const sent: string[][] = [];
  const error: string[] = [];
  const code = main({ argv: ["create", "--head", "agent/x", "--body-file", "body.md", "--body", BODY], dependencies: {
    run: (arguments_: string[]) => { sent.push(arguments_); },
    git: (arguments_: string[]) => (arguments_[0] === "diff" ? (arguments_.includes("--diff-filter=A") ? ACCEPTANCE_FILE : files.join("\0")) : (arguments_.includes("--abbrev-ref") ? "agent/x" : "abc123")),
    readFile: () => BODY,
    prHead: () => ({ ref: "agent/x", oid: "abc123" }),
    runAcceptance: () => 0,
    runMutation: () => 0,
    owner: () => "ceo",
    out: () => {},
    err: (line: string) => { error.push(line); },
  } });
  return { code, sent, err: error.join("") };
}

test("#5100 (4c) THROUGH `main`: the machinery refusal is wired in, sends nothing, and is not raised for a diff with no machinery in it", () => {
  const refused = open(["src/work-gate.ts", ACCEPTANCE_FILE]);
  assert.equal(refused.code, EXIT_NOTHING_SENT, refused.err);
  assert.match(refused.err, /touches the org's machinery/);
  assert.deepEqual(refused.sent, [], "nothing was sent to GitHub");

  const plain = open(["docs/readme-note.md", ACCEPTANCE_FILE]);
  assert.doesNotMatch(plain.err, /touches the org's machinery/, "POSITIVE CONTROL: the same body for a docs change is not asked for a flag");
});
