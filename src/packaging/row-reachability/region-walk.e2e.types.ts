import type { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import type { subjectAndRegionFacts } from "../../row-reachability/tree-facts.ts";
import type { memoryRows } from "./row-git-memory.test.support.ts";

/** The memory repository a carrier test walks, with the subject symbol it carries. */
export type CarrierFixture = ReturnType<typeof memoryRows> & { subject: string };

/** A carrier fixture with the Region body and the dependencies the walk is given. */
export type GhWalk = CarrierFixture & { body: string; deps: Parameters<typeof subjectAndRegionFacts>[1] };

/** The environment a sandboxed git command runs in. */
export type GitEnvironment = ReturnType<typeof sandboxGitEnvironment>;

/** What a carrier commit is made from: its environment, its temporary index, the symbol and the ref to write. */
export type CarrierCommit = { env: GitEnvironment; tmpIndex: string; symbol: string; ref: string };

/** A walk run inside a recording of `gh`, which hands back what it returns. */
export type RecordedWalk<T> = () => T;
