// eslint-disable-line unicorn/name-replacements -- the file name is the module path that the acceptance records and six importers name, so it stays
import type { CiJob } from "../ticket-port/ci-reads.ts";
import type { newestVerdictRun } from "../trunk/trunk-red.ts";
import type { TrunkSource } from "../trunk/trunk-red.types.ts";

/** `gh` as the caller has it: arguments in, stdout out, a refusal THROWN. */
export type Run = (ghArguments: string[]) => string;

/** The cross-repo leg of a pull request's head, as a CI job reads it. */
export type Leg = CiJob;

/** The verdict on a pull request's cross-repo leg: clear, a red it is to blame for, or a read that could not be made. */
export type CrossRepositoryRedVerdict = { kind: "clear" } | { kind: "cross-repo-red"; why: string; files: string[] } | { kind: "cannot-ask"; why: string };

/** The newest trunk verdict run, as the gate's own definition of a red `main` reads it. */
export type TrunkVerdictRun = NonNullable<ReturnType<typeof newestVerdictRun>>;

/** A code repository the project declares: its key, and its `owner/name`. */
export type DeclaredCodeRepository = { key: string; repo: string };

/** The test files a pull request's own leg failed on. */
export type OwnFiles = { files: string[] };

/** The inputs of the verdict on one pull request's cross-repo leg. */
export type CrossRepositoryRedInput = { number: string | number; repo: string; prBody: string | null | undefined; run: Run; codeRepositories?: readonly DeclaredCodeRepository[] };

/** The inputs of the verdict that reads the newest trunk run, once the leg has failed. */
export type VerdictFromTrunkInput = { source: TrunkSource; repo: string; run: Run; number: string | number; own: OwnFiles; prBody: string | null | undefined };

/** The inputs that read a pull request's failed leg at its head. */
export type FailedLegInput = { repo: string; number: string | number; run: Run; codeRepositories?: readonly DeclaredCodeRepository[] };

/** The failed leg at a pull request's head with its trunk source, or the verdict that ends the read first. */
export type FailedLegRead = { verdict: CrossRepositoryRedVerdict } | { source: TrunkSource; leg: Leg };

/** The trunk source of a declared code repository's leg, or the verdict that ends the read first. */
export type DeclaredLegSourceRead = { source: TrunkSource | null } | { verdict: CrossRepositoryRedVerdict };

/** The head's cross-repo leg, or the verdict that ends the read first. */
export type HeadLegRead = { leg: Leg | undefined } | { verdict: CrossRepositoryRedVerdict };

/** The inputs of the read of the newest trunk run's leg. */
export type NewestTrunkReadInput = { source: TrunkSource; repo: string; run: Run; number: string | number; own: OwnFiles };

/** The newest trunk run and its cross-repo job, or the verdict that ends the read first. */
export type NewestTrunkRead = { trunk: TrunkVerdictRun; trunkLeg: Leg } | { verdict: CrossRepositoryRedVerdict };

/** The newest trunk run and its cross-repo job. */
export type TrunkRunAndLeg = { trunk: TrunkVerdictRun; trunkLeg: Leg };

/** The inputs that read a leg's own failing files. */
export type LegOwnFilesInput = { repo: string; number: string | number; leg: Leg; run: Run };

/** The leg's own failing files, or the verdict that ends the read first. */
export type LegOwnRead = { own: OwnFiles } | { verdict: CrossRepositoryRedVerdict };

/** The inputs of the inherited-failure reads: the newest trunk run and its leg, the pull request's own files, and the reader. */
export type InheritedArguments = { trunk: TrunkVerdictRun; trunkLeg: Leg; own: OwnFiles; repo: string; run: Run; number: string | number };

/** The test files the pull request adds to the leg's failures, or the verdict that ends the read first. */
export type InheritedAddedRead = { added: string[] } | { verdict: CrossRepositoryRedVerdict };

/** The test files the newest trunk run's leg failed on, or the verdict that ends the read first. */
export type InheritedFilesRead = { inherited: string[] } | { verdict: CrossRepositoryRedVerdict };

/** The inputs of the verdict on the pull request body, once the added files are known. */
export type PrBodyVerdictInput = { added: string[]; trunk: TrunkVerdictRun; number: string | number; prBody: string | null | undefined };

/** The inputs that read one job's failing files from a run's failed log. */
export type FilesOfLegInput = { repo: string; runId: string; jobName: string; run: Run };

/** The failing files of one job, or why they could not be read. */
export type LegFilesRead = { files: string[] } | { cannotAsk: string };

/** The ticket keys of a body's `Cross-repo-red:` lines, and the text of each line that is not one. */
export type DeclaredTickets = { tickets: string[]; malformed: string[] };
