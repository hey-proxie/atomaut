import type { DeclaredIdentities } from "../../../review/review-trust.ts";
import type { checkoutPullRequestMerge } from "../../../specs/acceptance-commands.ts";
import type { OrgSideVerdict } from "../../../specs/acceptance-commands.types.ts";
import type { LineSink } from "../../index.types.ts";

/** One entry of a pull request's status checks: its name and its conclusion. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GitHub's statusCheckRollup: a check run's conclusion is null while it runs (packaging/work-gate/gate-builders-fixture.ts PENDING), and a commit status (StatusContext) in the same answer has no conclusion key at all
export type CheckRollupEntry = { name?: string; conclusion?: string | null; };

/** Reads the project's switches from the outside home, when something could use them. */
export type OutsideSwitchesReader = () => Readonly<Record<string, unknown>>;

/** Produces the org-side verdict of one pull request. */
export type ProduceVerdict = (pr: any) => OrgSideVerdict;

/** The readings the families are reduced to, for deciding that every family is off. */
export type FamilyReadings = { acceptanceOn: boolean; guardsOn: boolean; shadowGuards: boolean; shadowAcceptance: boolean; shadowOwned: boolean; };

/** What `gateContextOf` is given: the scope, the environment, the identities, the state directory, the log, the families and the seams. */
export type GateContextInput = { scope: string; env: Record<string, string | undefined>; declared: DeclaredIdentities; stateDir: string; log: LineSink; verdictOf?: ProduceVerdict; guardsOf?: ProduceVerdict; families: Families; };

/** The context one gate run is made in: the scope and its log, the checkout root, the identity test, the switches and the three families. */
export type GateContext = { scope: string; log: LineSink; repoRoot: string; byDeclaredIdentity: (pr: any) => boolean; switches: Readonly<Record<string, unknown>>; acceptance: ProduceVerdict; guards: ProduceVerdict; checkout: () => ReturnType<typeof checkoutPullRequestMerge>; };

/** What `familyStateOf` is given. */
export type FamilyStateInput = { scope: string; env: Record<string, string | undefined>; stateDir: string; log: LineSink; };

/** What `verdictStoreOf` is given: the file the verdicts are remembered in, and the log. */
export type VerdictStoreInput = { file: string; log: LineSink; };

/** What `verdictFamiliesOf` is given. */
export type VerdictFamiliesInput = { verdictOf?: ProduceVerdict; guardsOf?: ProduceVerdict; state: FamilyState; scope: string; repoRoot: string; stateDir: string; byDeclaredIdentity: (pr: any) => boolean; };

/** What `familyOf` is given: the family's state, its name, why it is deferred, and how it is produced. */
export type FamilyOfInput = { state: FamilyState; family: string; deferredWhy: string; produce: ProduceVerdict; };

/** What `runFamily` is given: the family's state, the verdict's key, the pull request, why it is deferred, and how it is produced. */
export type RunFamilyInput = { state: FamilyState; key: string; pr: any; deferredWhy: string; produce: ProduceVerdict; };

export type GateSeams = {
  openPrs: any[]; scope: string; env?: Record<string, string | undefined>; declared?: DeclaredIdentities; verdictOf?: (pr: any) => OrgSideVerdict;
  outsideSwitches?: () => Readonly<Record<string, unknown>>;
  guardsOf?: (pr: any) => OrgSideVerdict; stateDir?: string; log?: (line: string) => void;
};

export type GateResult = { armable: number[]; withheld: { number: number; why: string; }[]; };

export type Families = { acceptanceOn: boolean; guardsOn: boolean; shadowGuards: boolean; shadowAcceptance: boolean; shadowOwned: boolean; switches: Readonly<Record<string, unknown>>; };

export type FamilyState = {
  scope: string; env: Record<string, string | undefined>;
  known: (key: string) => OrgSideVerdict | undefined;
  remember: (key: string, verdict: OrgSideVerdict, number: number) => void;
  runsSpent: () => boolean;
  countRun: () => void;
};

