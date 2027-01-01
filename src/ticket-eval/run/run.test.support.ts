/**
 * Test support for `eval run`: a target repository with a pre-work commit and a later fix, an atomaut checkout whose two versions write different briefs, captured cases, and a host.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { casesDirectory } from "../capture/capture.ts";
import type { Results } from "../results.types.ts";
import type { CaseFixture, CaseWorld, HostPlaces, RunWorld } from "./run.test.support.types.ts";
import type { RunHost } from "./run.types.ts";
import { wallRefusal } from "./wall.ts";

/** Why a case that needs the sandbox is skipped, as on a runner whose kernel refuses user namespaces. */
export const NO_SANDBOX: string | false = wallRefusal() ?? false;

const BROKEN = 'export const sum = (a, b) => a - b;';
const FIXED = 'export const sum = (a, b) => a + b;';
const HIDDEN_TEST = [
  'import assert from "node:assert";', 'import { test } from "node:test";', 'import { sum } from "./sum.mjs";', 'test("sum adds", () => assert.equal(sum(1, 2), 3));', "",
].join("\n");

/** What a fake builder runs to solve the case, only when its brief is the better version's. */
export const SOLVE_WHEN_BETTER = `if grep -q better "$EVAL_TICKET_DIR/brief.md"; then echo '${FIXED}' > "$EVAL_TREE/sum.mjs"; fi`;

const PLAN = { version: 1, primaryMetric: "held-out-pass-rate", minimumImprovement: 0.1, minimumCases: 1, trialsPerCase: 1, maxMedianCostRise: 0.2 };

/** A fresh world with its repositories and a state directory, and a plan of one trial over one case. */
export function runWorld(): RunWorld {
  const root = temporaryDirectory("atomaut-test-eval-");
  const temporary = join(root, "tmp");
  mkdirSync(temporary, { recursive: true });
  const target = targetRepository(join(root, "widgets"));
  const atomaut = atomautRepository(join(root, "atomaut"));
  const plan = join(root, "plan.json");
  writeFileSync(plan, JSON.stringify(PLAN));
  const stateDirectory = join(root, "state");
  return { root, stateDir: stateDirectory, temporary, target, atomaut, plan, host: hostOf({ stateDirectory, temporary, source: target.repository, toolRoot: atomaut.repository }) };
}

/** The target repository made in `folder`: the broken pre-work commit, then the fix with its test. */
function targetRepository(folder: string) {
  const repository = newRepository(folder);
  const preWork = commit(repository, { "package.json": JSON.stringify({ name: "widgets", scripts: { test: "node --test" } }), "sum.mjs": BROKEN });
  const answer = commit(repository, { "sum.mjs": FIXED, "sum.test.mjs": HIDDEN_TEST });
  return { repository, preWork, answer, testsDiff: fixtureGit(repository, "diff", preWork, answer, "--", "sum.test.mjs") };
}

/** The atomaut checkout made in `folder`: `old` cannot be driven, then `plain` and `better` each write a brief of their own. */
function atomautRepository(folder: string) {
  const repository = newRepository(folder);
  const old = commit(repository, { "README.md": "before eval run\n" });
  const plain = commit(repository, { "src/ticket-eval/run/arm-brief.ts": armBrief("plain") });
  const better = commit(repository, { "src/ticket-eval/run/arm-brief.ts": armBrief("better") });
  return { repository, old, plain, better };
}

function newRepository(folder: string): string {
  mkdirSync(folder, { recursive: true });
  fixtureGit(folder, "init", "--quiet", "--initial-branch=main");
  return folder;
}

function commit(repository: string, files: Readonly<Record<string, string>>): string {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(repository, name, ".."), { recursive: true });
    writeFileSync(join(repository, name), text);
  }
  fixtureGit(repository, "add", "--all");
  fixtureGit(repository, "commit", "--quiet", "--allow-empty", "--message", "a commit");
  return fixtureGit(repository, "rev-parse", "HEAD").trim();
}

const armBrief = (version: string): string => `import { readFileSync, writeFileSync } from "node:fs";
const { ticket, place } = JSON.parse(readFileSync(process.argv[2], "utf8"));
writeFileSync(place.ticketDir + "/brief.md", "${version} brief of " + ticket.key);
`;

/** A host with live runs off, with `stateDirectory` and `temporary` of its own, whose history is read from `source` and whose arms come from `toolRoot`. */
function hostOf({ stateDirectory, temporary, source, toolRoot }: HostPlaces): RunHost {
  return {
    stateDir: stateDirectory, isLiveOn: () => false, tokenCap: 1_000_000, sourceOf: () => source, toolRoot, claude: "claude", model: "opus", effort: "high",
    env: { PATH: process.env.PATH, TMPDIR: temporary }, now: Date.now,
  };
}

/**
 * Writes a captured case into the state directory of `world`.
 * @param world the fixture it is a case of
 * @param fixture its key, its set and what differs from a case that can be run
 */
export function writeCase(world: CaseWorld, fixture: CaseFixture): void {
  const folder = join(casesDirectory(world.stateDir), fixture.key);
  for (const directory of ["builder", "held-out"]) mkdirSync(join(folder, directory), { recursive: true });
  writeFileSync(join(folder, "case.json"), JSON.stringify(caseFile(fixture)));
  writeFileSync(join(folder, "builder", "builder.json"), JSON.stringify(builderFile(fixture, world.target.preWork)));
  writeFileSync(join(folder, "builder", "ticket.md"), `# ${fixture.key}: sum adds\n\nMake sum add.\n`);
  writeFileSync(join(folder, "held-out", "tests.diff"), world.target.testsDiff);
}

const caseFile = ({ key, split = "development" }: CaseFixture) => ({ version: 1, ticket: key, split, capturedAt: "2027-01-01T00:00:00Z", ticketSource: "as-started", incomplete: [] });

/** The `builder.json` of the case `key`, whose pre-work commit is `preWork` unless `isWithoutPreWork`, and whose trials have `trialMinutes`. */
const builderFile = ({ key, isWithoutPreWork, trialMinutes = 2 }: CaseFixture, preWork: string) => ({
  ticket: { key, title: "sum adds" }, acceptance: "sum adds", repository: "acme/widgets", preWorkCommit: isWithoutPreWork ? null : preWork,
  environment: { platform: "linux", node: null, packageManager: "npm" }, provider: null, model: null, modelIds: [], effort: null,
  budgets: { trialMinutes, timeBudget: null }, check: { command: "npm test", from: "test" }, attachments: [],
});

/** The results file of the run kept in `folder`. */
export const resultsIn = (folder: string): Results => JSON.parse(readFileSync(join(folder, "results.json"), "utf8")) as Results;

/** What the run left in the temporary folder of `world`: nothing, once it has cleaned up. */
export const leftIn = (world: RunWorld): string[] => readdirSync(world.temporary);
