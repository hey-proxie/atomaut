// @ts-check
import type { CiRunRead, EvalPullRead, RowsPlumbing } from "../contracts/code-host-rows-plumbing.types.ts";
import type { CodeHostRows } from "../contracts/code-host-rows.ts";
import type { FakeRow, FakeRowsWorld } from "./code-host-rows.ts";

/** What a test seeds for this section beyond the world's rows and pull requests. */
export type FakePlumbing = {
  /** When a release was published (epoch ms; `null` is a release that carries no date), by `repo@tag`; an `Error` is the read GitHub refuses. */
  releases: Map<string, number | null | Error>;
  /** The newest completed `ci.yml` run that gates `main`, by repository; `null` is a repository with none, an `Error` the read GitHub refuses. */
  ciRuns: Map<string, CiRunRead | null | Error>;
  /** A workflow run's log by run id; `""` is a run GitHub says has none (expired, or never kept), an `Error` the read GitHub refuses. */
  runLogs: Map<number, string | Error>;
  /** A pull request as the review eval reads it, by `repo#number`. */
  evalPulls: Map<string, EvalPullRead>;
};

export const emptyPlumbing = (): FakePlumbing => ({ releases: new Map(), ciRuns: new Map(), runLogs: new Map(), evalPulls: new Map() });

/** The probe the fake's callers send to read the GraphQL pool: nothing runs it, so it only has to be told from the core pool's. */
const FAKE_GRAPHQL_POOL_PROBE: readonly string[] = Object.freeze(["fake", "graphql-pool"]);

/**
 * The fake has no program, so the runner the fake hands out throws when it is run; a test of that runner runs against the GitHub plugin.
 * @param what the program the runner stands for, named in the error
 */
const noProgram = (what: string) => (): never => {
  throw new Error(`the fake code host has no gh: ${what} runs against the GitHub plugin`);
};

const rowOf = (world: FakeRowsWorld, repo: string, number: number): FakeRow => {
  const row = repo === world.repo ? world.rows.get(number) : world.foreignRows.get(`${repo}#${number}`);
  if (row === undefined) throw new Error(`the fake holds no row ${repo}#${number}`);
  return row;
};

/**
 * Records the read in the world's calls, then makes it.
 * @param world the fake's world, whose calls the read is recorded in
 * @param line the call's text, as a test counts it
 * @param read the read itself, made after the call is recorded
 */
const noted = <T>(world: FakeRowsWorld, line: string, read: () => T): T => {
  world.calls.push(line);
  return read();
};

const reviewRowOf = (world: FakeRowsWorld, repo: string, number: number): Pick<FakeRow, "title" | "body"> => {
  const { title, body } = rowOf(world, repo, number);
  return { title, body };
};

/**
 * The operations act on the world a test seeds and ignore the `run` their caller hands them. Release, run and log reads answer from `world.tail.plumbing`, and row reads from the world's rows.
 * @param world the seeded world the operations read
 */
export function plumbingOperations(world: FakeRowsWorld): Pick<CodeHostRows, keyof RowsPlumbing> {
  return {
    releasePublishedAtOf: ({ repo, tag }) => noted(world, `releasePublishedAtOf ${repo}@${tag}`, () => seeded("release", world.tail.plumbing.releases.get(`${repo}@${tag}`), `${repo}@${tag}`)),
    gatingCiRunOf: ({ repo }) => noted(world, `gatingCiRunOf ${repo}`, () => seeded("workflow runs", world.tail.plumbing.ciRuns.get(repo), repo)),
    ciRunLogOf: ({ repo, id }) => noted(world, `ciRunLogOf ${repo} ${id}`, () => seeded("run log", world.tail.plumbing.runLogs.get(id), `run ${id}`)),
    restLabelNamesOf: ({ repo, number }) => noted(world, `restLabelNamesOf ${repo}#${number}`, () => [...rowOf(world, repo, number).labels]),
    graphqlPoolProbeArgs: () => FAKE_GRAPHQL_POOL_PROBE,
    answeringRunnerWith: () => noProgram("a runner of the code host's program that never throws"),
    pullForReviewEvalOf: ({ repo, number }) => noted(world, `pullForReviewEvalOf ${repo}#${number}`, () => ({ ...seeded("pull request", world.tail.plumbing.evalPulls.get(`${repo}#${number}`), `${repo}#${number}`) })),
    rowForReviewEvalOf: ({ repo, number }) => noted(world, `rowForReviewEvalOf ${repo}#${number}`, () => reviewRowOf(world, repo, number)),
  };
}

/**
 * The seeded answer, or the refusal a seeded `Error` is, or the refusal of a read the world holds nothing for, as GitHub refuses a release or a run that does not exist.
 * @param kind what the read is, named in the refusal
 * @param held what the world holds for the read: the answer, an `Error`, or nothing
 * @param name the release, run or row asked for, named in the refusal
 */
function seeded<Value>(kind: string, held: Value | Error | undefined, name: string): Value {
  if (held instanceof Error) throw held;
  if (held === undefined) throw new Error(`the fake holds no ${kind} for ${name}`);
  return held;
}
