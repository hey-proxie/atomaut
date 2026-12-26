/**
 * Every case goes through `fileRefusalReason` or `promoteRefusalReason`, never the new predicate alone, so a predicate that is right but not wired in fails here.
 * A `Waiting-for:` the gate cannot read is refused where it is written, because `parseWaits` keeps it as unreadable and nothing acts on one.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileRefusalReason } from "../../row-file/issue-body-and-region-checks.ts";
import { promoteRefusalReason } from "../../row-file/roadmap-and-milestone-checks.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { WAIT_STATES, parseWaits } from "../../holds/wait-condition.ts";
import { sandboxGitEnv } from "@hey-proxie/toolchain/lib/git-env";

const COMPLETE_BODY = "## Region\n\nscripts/foo.ts\n\n"
  + "## Acceptance\n\n```\nnpx tsx --test x\n```\n\n"
  + "## Open-check\n\n```\ngh issue view 735 --json state\n```\n";
const withWait = (line: string) => `${COMPLETE_BODY}\n${line}\n`;

const STATE_4090 = "Waiting-for: ceo's dispatched run https://github.com/a11ign/zz-throwaway-nightly-4090/actions/runs/37757279386 ends and its three readings "
  + "(run id, wall-clock, the 'N captures, about X minutes' line) are posted on this row";

const READABLE = [
  "closed #4090", "merged #4090", "closed a11ign/agent-org#410", "labelled needs:chairman #3229", "unlabelled answer:ceo #3490",
  "published agent-org@latest", "published @a11ign/agent-org@next >= 1.2.3", "atomaut latest = next", "@a11ign/agent-org latest = next",
  "tagged v0.85.7", "manual",
];

function assertRefusedNamingTheForms(line: string): void {
  const reason = fileRefusalReason(withWait(line));
  assert.match(String(reason), /REFUSING to file/, line);
  for (const form of ["closed #n", "merged #n", "labelled|unlabelled <label> #n", "published <pkg>@<dist-tag>", "<pkg> latest = next", "tagged <tag>", "manual", "answer:<session>"]) {
    assert.ok(String(reason).includes(form), `the refusal names \`${form}\`: ${reason}`);
  }
  assert.ok(String(reason).includes(line.replace(/^Waiting-for:\s*/, "").slice(0, 40)), "and quotes the line it refused");
}

test("1. THE FAILING CASE: #4090's own sentence is refused, with the forms and the answer:<session> remedy named", () => {
  for (const line of [STATE_4090, "Waiting-for: ceo's dispatched run ends", "Waiting-for: soon", "Waiting-for: closed the freeze row"]) {
    assertRefusedNamingTheForms(line);
  }
  const promotion = String(promoteRefusalReason(withWait(STATE_4090), 4090));
  assert.match(promotion, /REFUSING to (promote|file)[\s\S]*answer:<session>/, "a row that already exists is refused the same way");
});

test("2. POSITIVE CONTROL: every form the gate reads, and `manual`, is accepted, as a plain line, a heading and among several", () => {
  assert.equal(fileRefusalReason(COMPLETE_BODY), null, "the control body is fileable on its own");
  for (const wait of READABLE) {
    assert.equal(fileRefusalReason(withWait(`Waiting-for: ${wait}`)), null, wait);
    assert.equal(fileRefusalReason(withWait(`## Waiting-for: ${wait}`)), null, `heading: ${wait}`);
  }
  assert.equal(fileRefusalReason(withWait("Waiting-for: closed #1\nWaiting-for: manual")), null);
  const mixedRefusal = String(fileRefusalReason(withWait("Waiting-for: closed #1\nWaiting-for: soon")));
  assert.match(mixedRefusal, /soon/, "one unreadable line among readable ones is still refused");
  assert.deepEqual(READABLE.map((w) => parseWaits(`Waiting-for: ${w}`)[0].state).filter((s) => s === "unreadable"), [], "the list is the gate's own grammar");
  assert.ok(WAIT_STATES.length > 0);
});

/** `--promote=` reads the Region's directory on `origin/main` of the checkout, which the acceptance fixture (a fresh `git init` with no remote) does not have. */
const SKIP_NO_ORIGIN = (() => {
  try {
    execFileSync("git", ["-C", HOME_CHECKOUT, "rev-parse", "--verify", "--quiet", "origin/main"], { stdio: "ignore", env: sandboxGitEnv() });
    return false;
  } catch {
    return "the checkout has no origin/main, so `--promote=` cannot read the Region's directory on it (#855); the file-filing half of the positive control still runs";
  }
})();

test("2b. POSITIVE CONTROL, PROMOTE: every form the gate reads is accepted by `--promote=` too", { skip: SKIP_NO_ORIGIN }, () => {
  for (const wait of READABLE) {
    assert.equal(promoteRefusalReason(withWait(`Waiting-for: ${wait}`), 1), null, `promote: ${wait}`);
  }
});

test("3. a body with no Waiting-for line is accepted as today, and one inside a fence is not read as a line", () => {
  assert.equal(fileRefusalReason(COMPLETE_BODY), null);
  assert.equal(fileRefusalReason(`${COMPLETE_BODY}\nThe row once carried a Waiting-for: note in prose.\n`), null, "mid-sentence is not a line");
  assert.equal(fileRefusalReason(`${COMPLETE_BODY}\n\`\`\`\nWaiting-for: soon\n\`\`\`\n`), null, "a fenced example is not a wait");
  assert.equal(fileRefusalReason(`${COMPLETE_BODY}\n~~~\nWaiting-for: soon\n~~~\n`), null);
  assert.equal(fileRefusalReason(withWait("Waiting-for:")), null, "an empty value is no wait, as parseWaits reads it");
});
