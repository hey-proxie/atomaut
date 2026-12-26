// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the CLI runs in an empty temp directory with a body that runs nothing, and the merge is a repository made here, so nothing reaches `gh`
/**
 * The cases of `acceptance-commands.test.ts` that are about the programs: the CLI entry as `ci.yml` starts it, and an acceptance command run for real in a merge checkout.
 * One start per branch of the CLI: unset, the exempt author, and a person who names it. An empty `PR_AUTHOR` is the unset branch (`environment.PR_AUTHOR || undefined`) and a person with no forged line is the
 * forged one with less in the body; `acceptance-commands.test.ts` holds both against the functions.
 * The CLI test deletes `PR_AUTHOR` first, so the runner's own environment cannot set the author the unset case reads.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

import { orgSideAcceptanceVerdict } from "./acceptance-commands.ts";
import type { CliRun, MergeFixture } from "./acceptance-commands.types.ts";
import { INSIDE, reviewTrustOf } from "../review/review-trust.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";

const BODY = "Acceptance: none — the body's own\n\nCloses: none — a test body\n";
const BOT = "dependabot[bot]";
const BASE = "a11ign/a11ign";
const DECLARED = { exact: ["a11ign-worker[bot]"], pattern: [] as RegExp[] };
const isDeclaredAuthor = (pr: any) => reviewTrustOf(pr, DECLARED) === INSIDE;
const agentPr = (over: Record<string, unknown> = {}) => ({ number: 7, headRefName: "agent/some-row-1502", isCrossRepository: false,
  headRepository: { name: "a11ign" }, author: { login: "a11ign-worker[bot]" }, ...over });

test("(b) the CLI entry: PR_AUTHOR unset or empty is refused and exits 1; dependabot[bot] is read and passes; a person naming it in the body is refused", () => {
  assertCliAuthorRules(temporaryDirectory("acceptance-author-cli-"));
});

/** A real repository: `main`, then a branch adding `.acceptance/<name>.md`, then their `--no-ff` merge (what `refs/pull/N/merge` is). Returns the directory and the marker the command writes. */
function mergeFixture(): MergeFixture {
  const directory = temporaryDirectory("org-side-acceptance-");
  const git = (...commandArguments: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...commandArguments], { cwd: directory, encoding: "utf8", env: sandboxGitEnvironment() }).trim();
  const marker = join(directory, "COMMAND-RAN");
  git("init", "-q", "-b", "main");
  writeFileSync(join(directory, "README.md"), "base\n");
  git("add", "."); git("commit", "-q", "-m", "base");
  git("checkout", "-q", "-b", "agent/some-row-1502");
  mkdirSync(join(directory, ".acceptance"));
  writeFileSync(join(directory, ".acceptance", "agent~some-row-1502.md"), `## Acceptance\n\n\`\`\`bash\nnode -e "require('node:fs').writeFileSync('COMMAND-RAN', 'ran')"\n\`\`\`\n`);
  git("add", "."); git("commit", "-q", "-m", "work");
  const head = git("rev-parse", "HEAD");
  git("checkout", "-q", "main");
  git("merge", "-q", "--no-ff", "-m", "merge", "agent/some-row-1502");
  return { directory, marker, head };
}

test("(1502 e) END TO END, a real process: an agent pull request's command RUNS in the checkout, and the same pull request from a fork executes nothing", () => {
  const { directory, marker, head } = mergeFixture();
  assertAgentRunsAndForkDoesNot(directory, marker, head);
});

function assertAgentRunsAndForkDoesNot(directory: string, marker: string, head: string): void {
const checkout = () => directory;
const eligible = orgSideAcceptanceVerdict(agentPr({ headRefOid: head, body: "Closes: none -- a fixture\n" }), { byDeclaredIdentity: isDeclaredAuthor, baseRepo: BASE, checkout });
assert.ok(existsSync(marker), `POSITIVE CONTROL: the command ran in the checkout (${eligible.kind}: ${eligible.lines.join(" | ")})`);
assert.ok(eligible.lines.some((line) => line.startsWith("ACCEPTANCE: RAN")), eligible.lines.join("\n"));
rmSync(marker);

const fork = orgSideAcceptanceVerdict(agentPr({ headRefOid: head, body: "Closes: none -- a fixture\n", isCrossRepository: true, headRepository: { name: "fork" } }),
  { byDeclaredIdentity: isDeclaredAuthor, baseRepo: BASE, checkout });
assert.equal(fork.kind, "not-run");
assert.equal(existsSync(marker), false, "the fork's identical command was never executed");
assert.deepEqual(fork.lines, [], "and no report of it exists");

const stranger = orgSideAcceptanceVerdict(agentPr({ headRefOid: head, author: { login: "a-stranger" } }), { byDeclaredIdentity: isDeclaredAuthor, baseRepo: BASE, checkout });
assert.equal(stranger.kind, "not-run");
assert.equal(existsSync(marker), false, "a same-repository agent branch by no org identity executes nothing either");
}

function assertCliAuthorRules(directory: string): void {
delete process.env.PR_AUTHOR;
const job = (environment: Record<string, string>, body: string = BODY) => spawnSync("node", [new URL("../commands/specs/acceptance-commands-cli.ts", import.meta.url).pathname],
  { cwd: directory, encoding: "utf8", env: sandboxGitEnvironment({ PR_BODY: body, ...environment }) });
assertRefusedCli(job, {});
const read = job({ PR_AUTHOR: BOT });
assert.match(read.stdout, /ACCEPTANCE-SOURCE: body \(exempt author dependabot\[bot\]/, read.stdout + read.stderr);
assert.doesNotMatch(read.stdout, /ACCEPTANCE: MISSING/);
assert.equal(read.status, 0, `CONTROL: the exempt author's body runs and passes: ${read.stdout}${read.stderr}`);
const forged = job({ PR_AUTHOR: "a-person" }, `Author: ${BOT}\n${BODY}`);
assert.match(forged.stdout, /ACCEPTANCE-SOURCE: none \(/, forged.stdout);
assert.notEqual(forged.status, 0);
}

function assertRefusedCli(job: CliRun, environment: Record<string, string>): void {
  const refused = job(environment);
  assert.match(refused.stdout, /ACCEPTANCE-SOURCE: none \(/, `${JSON.stringify(environment)}: ${refused.stdout}${refused.stderr}`);
  assert.match(refused.stdout, /ACCEPTANCE: MISSING/);
  assert.notEqual(refused.status, 0, `${JSON.stringify(environment)}: a refused source is a red job`);
}
