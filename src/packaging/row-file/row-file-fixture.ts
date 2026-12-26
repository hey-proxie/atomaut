/**
 * Shared by the row-file test files: the skips, the scratch project, the filing fakes and the captured-output helpers, so each subject file reads one set.
 */
import { test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { OUT_OF_RELEASE_LABEL as OUT_OF_RELEASE } from "../../project/project-vocabulary.ts";
import { trackedTopLevelDirectories } from "../../specs/region-paths.ts";
import { dirname, join } from "node:path";
import { appendFiledBy } from "../../row-file/issue-body-and-region-checks.ts";
import { createIssue } from "../../row-file/roadmap-and-milestone-checks.ts";
import { REPO } from "../../project/project-identity.ts";
import { substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow as worldRow } from "../../plugins/fakes/code-host-rows.ts";
import { connectionOf, readsRowsByLabel } from "../row-state/rows-by-label-fixtures.ts";
import { answeringProgramsSync } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { RESOURCES } from "../../project/project-vocabulary.ts";
import type { BoardItemAdd, CapturedWrites, FilingFailure, FilingRunGiven, ProjectAssertion, ReadBackOverrides, RunBody, WriteHandler } from "./row-file-fixture.types.ts";

/** Skipped only where the project checkout has no tracked packages/ tree. */
export const SKIP_NO_PACKAGES = trackedTopLevelDirectories().includes("packages") ? false
  : "the project checkout has no tracked packages/ tree: this reader is agent-org's own product tree and belongs to row 5 of this series";

/** Skipped only where the project declares no vocabulary.resources. */
export const SKIP_NO_RESOURCES = RESOURCES.length === 0 ? "the project declares no vocabulary.resources, so there is no fleet/lab routing to read: this reader is agent-org's own resources list and belongs to row 5 of this series" : false;

/**
 * Declares a test that runs `assertInProject` inside a scratch project built from `files`.
 * @param name the test's title
 * @param files the paths and contents of the scratch project
 * @param assertInProject the assertions to run inside that project
 */
export function testInProject(name: string, files: Record<string, string>, assertInProject: ProjectAssertion): void {
  test(name, () => inScratchProject(files, () => assertInProject()));
}

/**
 * Runs `body` inside a throwaway folder holding `files`, with the working directory moved into it. git's one question there, which files are tracked under a path, is answered from those files, so no program starts.
 * The tests read the working directory the way the tool does, so the files they name must be in the folder, not in the tool's own checkout.
 * @param files the project's paths mapped to their contents
 * @param body the code to run inside that folder
 */
export function inScratchProject<T>(files: Record<string, string>, body: RunBody<T>): T {
  const directory = mkdtempSync(join(tmpdir(), "row-file-scratch-"));
  try {
    writeScratchFiles(directory, files);
    return answeringProgramsSync(listingOf(Object.keys(files)), () => runInDirectory(directory, body));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * Answers the two questions git is asked there, and no other program: `ls-files -- <prefix>` with the files of `tracked` at or under the prefix, and `ls-tree`, the read of the project checkout's root files, as git does where there is no repository.
 * `row-file-fixture.e2e.test.ts` holds that the first answer is real git's.
 * @param tracked the paths the scratch project holds
 */
const listingOf = (tracked: string[]): StandIn => ({ file, args }) => {
  if (file !== "git") return undefined;
  if (args[0] === "ls-tree") return { status: NOT_A_REPOSITORY_STATUS };
  return args[0] === "ls-files" && args[1] === "--" ? { stdout: listedUnder(tracked, args[2] ?? "") } : undefined;
};

/** What `git ls-files -- <prefix>` prints for a repository tracking `tracked`: the file named `prefix`, or the files under that folder. */
export function listedUnder(tracked: string[], prefix: string): string {
  const folder = prefix.endsWith("/") ? prefix : `${prefix}/`;
  return tracked.filter((path) => path === prefix || path.startsWith(folder)).map((path) => `${path}\n`).join("");
}

/** The status git ends with where the directory is in no repository. */
const NOT_A_REPOSITORY_STATUS = 128;

/**
 * Writes `files` under `dir`, creating the folders they sit in.
 * @param directory the directory the files go under
 * @param files the paths and contents to write
 */
function writeScratchFiles(directory: string, files: Record<string, string>): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(directory, file)), { recursive: true });
    writeFileSync(join(directory, file), text);
  }
}

/**
 * Runs `body` with the working directory moved to `dir`, and moved back afterwards.
 * @param directory the directory to run in
 * @param body the code to run there
 */
function runInDirectory<T>(directory: string, body: RunBody<T>): T {
  const before = process.cwd();
  try { process.chdir(directory); return body(); } finally { process.chdir(before); }
}

/**
 * It names a product path as well as a lab one: rowTracker files a row with no product path in its Region in the org tracker, and these tests are about the project's own tracker.
 */
export const COMPLETE_BODY = "## Region\n\npackages/lab/src/packaging/foo.ts\npackages/cli/src/foo.ts\n\n"
  + "## Acceptance\n\n```\nnpx tsx --test x\n```\n\n"
  + "## Open-check\n\n```\ngh issue view 735 --json state\n```\n";

export const PIPELINE_LANE = { lane: "the pipeline", owner: "dispatcher", branchPrefixes: ["dispatcher/"],
  paths: [".github/workflows/"], why: "trunk health", except: [".github/workflows/consumer-gate.yml"] };

export const DOCS_LANE = { lane: "docs", owner: "pm", branchPrefixes: ["pm/"], paths: ["docs/"], why: "docs" };

export const FILED_URL = "https://github.com/a11ign/a11ign/issues/900";

/** The fake code host the last {@link afterRun} made: a test reads what the filing wrote to it. */
export const filed: { current: ReturnType<typeof afterFiling> } = { current: afterFiling("") };

/**
 * Every filing declares a release: row-file refuses a row with neither a milestone nor `out-of-release`, because the org's health check reads such a row as a finding within thirty minutes. The milestone is forwarded untouched, and `withFiledBy` appends `--body` last, so the milestone sits before it.
 */
export const RELEASE = ["--milestone", "CI reset"];

/** The milestone reader for the refusal's suggestions, injected so no test reaches GitHub. */
export const MILESTONES = () => ["CI reset", "Road to version one"];

/** A happy-path filing through the fake code host, with `overrides` and, where `failure` names one, the operation that fails with its message: the exit code, and what was said on stderr. */
export function filingReportingStderr(overrides: Record<string, unknown> = {}, failure?: FilingFailure) {
  const argv = ["--title", "x", "--body", COMPLETE_BODY, "--session=worker-contracts", ...RELEASE];
  const dependencies = happyDependencies("worker-contracts", "backlog", overrides);
  if (failure !== undefined) filed.current.world.failures.set(failure.operation, new Error(failure.message));
  const { result: code, text: stderr } = capturingWrites("stderr", () => createIssue(argv, { ...dependencies, ...overrides }));
  return { code, stderr };
}

/**
 * The happy-path dependencies, so each test overrides only what it means to test. The empty lane list keeps these tests independent of docs/lane-ownership.json's real contents.
 * @param session the session that files the row
 * @param label the board label the row reads back with
 * @param given the overrides for this filing
 * @param given.readBackBody the body the row reads back with, when not the filed one
 * @param given.readBackMilestone the milestone the row reads back with, when not the default
 */
export function happyDependencies(session: string, label: string, { readBackBody, readBackMilestone, ...overrides }: Record<string, unknown> & ReadBackOverrides = {}) {
  return {
    spawnGh: () => FILED_URL,
    run: filingRun({ session, overrides, readBackBody, readBackMilestone }),
    fetchBoardStatus: () => (label === "ready" ? "Ready" : "Backlog"),
    fetchLabels: () => ({ number: 900, title: "a real row", labels: [label, "lane:any"] }),
    moveStatus: () => ({ moved: true as const }),
    milestones: MILESTONES,
    ...NO_LANE_OR_LABEL_STEPS,
    ...overrides,
  };
}

/** The steps a happy-path filing takes without a lane file or a label write: no lanes are configured and no label is ensured. */
const NO_LANE_OR_LABEL_STEPS = { loadLanesConfig: () => ({ lanes: [] }), ensureLabels: () => {} };

/**
 * The `run` a happy-path filing reads back through: the override when one is given, otherwise a fake host holding the filed row.
 * @param given the filing's session and overrides, and the body and milestone the row reads back with
 * @param given.session the session that files the row
 * @param given.overrides the overrides for this filing
 * @param given.readBackBody the body the row reads back with, when not the filed one
 * @param given.readBackMilestone the milestone the row reads back with, when not the default
 */
function filingRun(given: FilingRunGiven): ReturnType<typeof afterRun> {
  const { session, overrides, readBackBody, readBackMilestone } = given;
  return ("run" in overrides ? overrides.run : afterRun(readBackBody ?? appendFiledBy(COMPLETE_BODY, session), readBackMilestone)) as ReturnType<typeof afterRun>;
}

/**
 * The `run` of the fake code host after a filing (see {@link afterFiling}); `filed` is that host. A filing's duplicate-title read goes through it, so no test reaches a real `gh`.
 * @param body the row body the fake host holds
 * @param milestone the milestone the row reads back with
 */
export function afterRun(body: string, milestone = "CI reset") {
  filed.current = afterFiling(body, milestone);
  return filed.current.run;
}

/**
 * The fake code host after a filing: row #900 carries `body` and the `milestone` it reads back as. The read-back is the evidence a filing worked, since `gh` accepting a flag does not set the field. A filing lands in the repository its Region names, so the row is #900 in each repository a test may file into. The `run` answers only the claimed rows' by-label read, which is the blast radius's (another step).
 * @param body the row body the fake host holds
 * @param milestone the milestone the row reads back with
 */
export function afterFiling(body: string, milestone = "CI reset") {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = REPO;
  seedFiledRow(world, body, milestone);
  substituteCodeHost(host);
  const log = recordWrites(host);
  return { host, world, log, run: labelReadRun };
}

/**
 * The `run` of the fake host after a filing: the by-label read answers with the claimed rows, and any other command with nothing.
 * @param _command the command, which the fake host does not read
 * @param arguments_ the arguments of the command
 */
function labelReadRun(_command: string, arguments_: string[]): string {
  return readsRowsByLabel(arguments_) === null ? "" : connectionOf([]);
}

/**
 * Puts row #900 into the fake world, carrying `body` and reading back as `milestone` in each repository a filing may name, the world's own repository being already set.
 * @param world the fake world the row goes into
 * @param body the row body the fake host holds
 * @param milestone the milestone the row reads back with
 */
function seedFiledRow(world: ReturnType<typeof createFakeCodeHost>["rowsWorld"], body: string, milestone: string): void {
  const row = worldRow(world, 900, { body });
  world.rows.set(900, row);
  const repositories = new Set([REPO, "a11ign/a11ign", "a11ign/agent-org"]);
  for (const repository of repositories) {
    if (repository !== world.repo) world.foreignRows.set(`${repository}#900`, row);
    world.filing.rowMilestones.set(`${repository}#900`, milestone);
  }
}

/**
 * Wraps the fake host's board add and label write so each one is logged, in the order it happens, before it goes through.
 * @param host the fake code host whose writes are logged
 */
function recordWrites(host: ReturnType<typeof createFakeCodeHost>) {
  const log = { order: [] as string[], itemAdds: [] as BoardItemAdd[], edits: [] as string[][] };
  const code = host.rows!;
  const addToProject = code.addRowToProject;
  code.addRowToProject = (request) => { log.order.push("board"); log.itemAdds.push({ owner: request.owner, number: request.projectNumber, url: request.url }); addToProject(request); };
  const addLabels = code.addLabelsToRowIn;
  code.addLabelsToRowIn = (request) => { log.order.push(`label:${request.labels[0]}`); log.edits.push([...request.labels]); addLabels(request); };
  return log;
}

/**
 * The read-back of a row filed out of release: it carries the `out-of-release` label beside the board and lane ones, because the read-back checks for it.
 */
export const READ_BACK_OUT_OF_RELEASE = {
  fetchLabels: () => ({ number: 900, title: "a real row", labels: ["backlog", "lane:any", OUT_OF_RELEASE] }),
};

/** Runs `run` with the process's `stream` taking what it writes into `text`, and returns what `run` returned with that text. */
export function capturingWrites<T>(stream: "stdout" | "stderr", run: RunBody<T>): CapturedWrites<T> {
  let text = "";
  const result = redirectWrites(stream, (chunk) => { text += chunk; }, run);
  return { result, text };
}

/**
 * Runs `run` with each write to `stream` handed to `onWrite` instead, and the stream's own write restored afterwards.
 * @param stream the stream whose writes are redirected
 * @param onWrite what each written chunk is handed to
 * @param run the code to run while the writes are redirected
 */
function redirectWrites<T>(stream: "stdout" | "stderr", onWrite: WriteHandler, run: RunBody<T>): T {
  const original = process[stream].write;
  try {
    process[stream].write = ((chunk: string) => { onWrite(chunk); return true; }) as typeof original;
    return run();
  } finally {
    process[stream].write = original;
  }
}

export function fileCapturingStderr(body: string, labels: string[]) {
  const argv = ["--title", "a real row", "--body", body, "--session=worker-contracts", ...RELEASE];
  const ensured: string[][] = [];
  const { result: code, text: stderr } = capturingWrites("stderr", () => createIssue(argv, {
    ...happyDependencies("worker-contracts", "backlog", {
      fetchLabels: () => ({ number: 900, title: "a real row", labels }),
    }),
    run: afterRun(appendFiledBy(body, "worker-contracts")),
    ensureLabels: (requested: string[]) => { ensured.push(requested); },
  }));
  return { code, stderr, ensured: ensured[0]?.toSorted((a, b) => (a < b ? -1 : Number(a > b))) };
}

/**
 * @param argv the arguments of the filing command being run
 * @param overrides further dependency overrides handed to `fileWith`
 * @param readBackMilestone what the filed row's milestone READS BACK as. `CI reset` is what `FILER`
 *   declares; a filing that declares `out-of-release` by label alone lands in `Out of release` instead,
 *   because `outOfReleaseArgv` adds it -- and since #1962 the read-back expects what was FILED, not what
 *   the filer typed, so a fixture still answering `CI reset` there describes a row that was never created.
 */
export function fileWatching(argv: string[], overrides: Record<string, unknown> = {},
  readBackMilestone = "CI reset") {
  const moved: string[] = [];
  const { result, text: said } = capturingWrites("stderr", () => fileWith(argv, {
    readBackMilestone,
    moveStatus: (_n: number, status: string) => { moved.push(status); return { moved: true as const }; },
    ...overrides,
  }));
  const added = filed.current.log.edits.flat();
  return { code: result.code, created: result.created as string[] | null, added, moved, said };
}

/**
 * Files with `argv`, answering every lookup from fixtures -- nothing here reaches GitHub.
 * @param argv the arguments of the filing command
 * @param overrides dependency overrides handed to the filing, on top of the happy path
 */
export function fileWith(argv: string[], overrides: Record<string, unknown> = {}) {
  let created: string[] | null = null;
  const code = createIssue(argv, {
    ...happyDependencies("worker-contracts", "backlog", overrides),
    spawnGh: (a: string[]) => { created = a; return FILED_URL; },
    ...overrides,
  });
  return { code, created };
}

export const FILER = ["--title", "a real row", "--body", COMPLETE_BODY, "--session=worker-contracts", ...RELEASE];

export const lanesIn = (labels: readonly string[]) => [...new Set(labels.filter((label) => label.startsWith("lane:")))];
