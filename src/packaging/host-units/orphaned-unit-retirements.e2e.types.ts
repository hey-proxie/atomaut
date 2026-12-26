import type { GitStub } from "./index.types.ts";

/** A retirement fixture repository: its directory, the git stub that reads it, and the commit on the unmerged ref. */
export type RetirementRepository = { directory: string; git: GitStub; pendingSha: string };

/** The dependencies a retirement check reads a history through: the shipped directory and the git stub. */
export type RetirementDependencies = { shippedDir: string; git: GitStub };

/** One history to run the retirement checks against, with the commit that adds the unmerged unit. */
export type RetirementWorld = { deps: RetirementDependencies; sha: string };

/** The body of a test that runs against a retirement fixture repository. */
export type RetirementBody = (repository: RetirementRepository) => void;

/** Makes one retirement world to test against. */
export type RetirementWorldMaker = () => RetirementWorld;
