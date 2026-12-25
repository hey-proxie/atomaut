/**
 * The acceptance gate on unarmed pull requests (agent-org#1502, #1503): the org-side verdicts that decide which unarmed pull requests may be armed,
 * the outside shadows that record beside them, and the switches that turn each family on.
 */
import { join } from "node:path";
import { readJsonObject } from "../../../claim-stall/stall-causes-and-claim-readings.ts";
import { writeJsonObject } from "../../../claims/claim-stall.ts";
import { acceptanceGateOf, firstRefusalOf, treeWideGuardVerdict } from "../../pr-orders/pr-gate-readings.ts";
import { allSlotsHeld } from "../../../suite-slots/suite-slot-hold.ts";
import { treeWideGuardFilesIn, runTreeWideGuards, isOutsideGuardsOn, shadowGuardsVerdict, guardSweepJobOf, namedJobOf } from "../../../lib/tree-wide-guard-org-side.ts";
import { ownedPathsVerdict, ownedPathsJobOf, shadowOwnedPathsVerdict, isOutsideOwnedPathsOn } from "../../../ownership/owned-path-signoff.ts";
import { readFileSync } from "node:fs";
import { newestPerName } from "../../../ci/newest-check-run.ts";
import { decisionSwitchesPath, readSwitches } from "../../../decisions/decision-provider.ts";
import { HOME_SETTINGS } from "../../../project/project-config.ts";
import { printDiagnostic, processState } from "../../../routes/triage-provider.ts";
import { checkoutPullRequestMerge, orgSideAcceptanceEligibility, orgSideAcceptanceVerdict, installPullRequestCheckout, releasePullRequestCheckout, shadowAcceptanceVerdict, isOutsideAcceptanceOn } from "../../../specs/acceptance-commands.ts";
import { INSIDE, declaredIdentities, reviewTrustOf } from "../../../review/review-trust.ts";
import { REVIEWER_STATE_DIR } from "../../vocabulary.ts";
import { attempt } from "../../../lib/attempt.ts";
import type { OrgSideVerdict } from "../../../specs/acceptance-commands.types.ts";
import type { DeclaredIdentities } from "../../../review/review-trust.types.ts";

/** agent-org#1580: the switches of the project this tool serves; absent or unusable is `{}`, which is every flag off. */
const outsideSwitchesOfHome = () => readSwitches(decisionSwitchesPath(HOME_SETTINGS), { diagnostic: printDiagnostic, state: processState, read: readFileSync });

/** agent-org#1502: where the org-side acceptance gate is switched ON. OPT-IN, unlike `GREEN_UNARMED_SWITCH_ENV`: it runs a command the pull request names, on the host. */
export const ACCEPTANCE_GATE_SWITCH_ENV = "A11IGN_PR_ACCEPTANCE_BY_GATE";
/** agent-org#1503: where the org-side TREE-WIDE GUARDS are switched ON. A second, independent switch: it runs the pull request's own test files, on the host. */
export const TREE_WIDE_GUARDS_SWITCH_ENV = "A11IGN_PR_TREE_WIDE_GUARDS_BY_GATE";
/** How many org-side runs (acceptance commands and guard runs together) one tick may RUN; the rest are withheld "deferred" and run on a later tick, so one tick is never the length of a suite times a queue. */
export const MAX_ACCEPTANCE_RUNS_PER_TICK = 2;

/**
 * The a11ign `acceptance` job's verdict on a head (see `namedJobOf`). `null` is read by the shadow as not-compared, never as agreement.
 * @param rollup the head's status checks
 */
export const acceptanceJobOf = (rollup: { name?: string; conclusion?: string | null; }[] | null | undefined): "pass" | "fail" | null => namedJobOf(rollup, "acceptance");

/**
 * agent-org#1502 (ADR 0045 cut c): THE ORG-SIDE VERDICTS GATE ARMING. Of the unarmed candidates, the same-repository `agent/*` ones by a declared
 * identity (`orgSideAcceptanceEligibility`, and ONLY those) get each switched-on family run on the host, in a checkout of the pull request's merge ref, and
 * are armed only on a `pass` of every one AT THEIR CURRENT HEAD; the rest of the unarmed are returned untouched. A verdict is remembered by head (`pass` and
 * `fail`, never `not-run`), so a failing pull request is not re-run every tick and a push is. Two families: the pull request's acceptance command
 * (#1502) and its tree-wide guards (#1503), which are a11ign's `guardSweep` read on the org side.
 *
 * SWITCHES: `A11IGN_PR_ACCEPTANCE_BY_GATE=on` and `A11IGN_PR_TREE_WIDE_GUARDS_BY_GATE=on`, each alone. Both off (the default), `armable` is `unarmed` and
 * nothing is read, checked out or run. The one-line revert in code is the call site in `readArmingOf`.
 *
 * The outside shadows record their verdicts in the log and never block an arming, and the acceptance shadow reuses the verdict the gate remembers by head, so it costs no extra run.
 *
 * @param unarmed the candidates still unarmed
 * @param seams the pull requests, the scope, the environment and the families' readings
 * @param seams.openPrs the scope's open pull requests
 * @param seams.scope the repository the pull requests belong to
 * @param seams.env the tick's environment, which holds the family switches
 * @param seams.declared who the org declares, when the caller already has them
 * @param seams.verdictOf the acceptance family's verdict, when a test hands one
 * @param seams.guardsOf the tree-wide guards' verdict, when a test hands one
 * @param seams.stateDir the directory the remembered verdicts are kept in
 * @param seams.log where a line about the gate is said, stderr by default
 * @param seams.outsideSwitches the project's `decisions.json` switches, read only when something could use them; `outside.guards` on records a shadow guard verdict and arms nothing
 * @returns `armable` for `settleUnarmedPrs`, `withheld` for the order
 */
export function gateUnarmedOnAcceptance(unarmed: number[], { openPrs, scope, env = process.env, declared = declaredIdentities(), verdictOf, guardsOf, stateDir = REVIEWER_STATE_DIR, log = (line: string) => process.stderr.write(line), outsideSwitches = outsideSwitchesOfHome }: GateSeams): GateResult {
  if (unarmed.length === 0) return { armable: unarmed, withheld: [] };
  const families = familiesOf(env, outsideSwitches);
  if (everyFamilyOff(families)) return { armable: unarmed, withheld: [] };
  const ctx = gateContextOf({ scope, env, declared, stateDir, log, verdictOf, guardsOf, families });
  const gated = acceptanceGateOf(unarmed, {
    prOf: (number) => openPrs.find((pr) => Number(pr.number) === number),
    gateOf: (pr) => gateOfPr(pr, families, ctx),
  });
  for (const { number, why } of gated.withheld) log(`acceptance-gate: #${number} is NOT armed -- ${why}.\n`);
  return gated;
}

type GateSeams = {
  openPrs: any[]; scope: string; env?: Record<string, string | undefined>; declared?: DeclaredIdentities; verdictOf?: (pr: any) => OrgSideVerdict;
  outsideSwitches?: () => Readonly<Record<string, unknown>>;
  guardsOf?: (pr: any) => OrgSideVerdict; stateDir?: string; log?: (line: string) => void;
};

type GateResult = { armable: number[]; withheld: { number: number; why: string; }[]; };

type Families = { acceptanceOn: boolean; guardsOn: boolean; shadowGuards: boolean; shadowAcceptance: boolean; shadowOwned: boolean; switches: Readonly<Record<string, unknown>>; };

type FamilyState = {
  scope: string; env: Record<string, string | undefined>;
  known: (key: string) => OrgSideVerdict | undefined;
  remember: (key: string, verdict: OrgSideVerdict, number: number) => void;
  runsSpent: () => boolean;
  countRun: () => void;
};

function familiesOf(env: Record<string, string | undefined>, outsideSwitches: () => Readonly<Record<string, unknown>>): Families {
  const acceptanceOn = env[ACCEPTANCE_GATE_SWITCH_ENV] === "on";
  const guardsOn = env[TREE_WIDE_GUARDS_SWITCH_ENV] === "on";
  const switches = outsideSwitches();
  return {
    acceptanceOn, guardsOn, switches,
    shadowGuards: !guardsOn && isOutsideGuardsOn(switches),
    shadowAcceptance: !acceptanceOn && isOutsideAcceptanceOn(switches),
    shadowOwned: isOutsideOwnedPathsOn(switches),
  };
}

function gateContextOf({ scope, env, declared, stateDir, log, verdictOf, guardsOf, families }: { scope: string; env: Record<string, string | undefined>; declared: DeclaredIdentities; stateDir: string; log: (line: string) => void; verdictOf?: (pr: any) => OrgSideVerdict; guardsOf?: (pr: any) => OrgSideVerdict; families: Families; }) {
  const repoRoot = env.A11IGN_ACCEPTANCE_REPO_ROOT ?? process.cwd();
  const byDeclaredIdentity = (pr: any) => reviewTrustOf(pr, declared) === INSIDE;
  const state = familyStateOf({ scope, env, stateDir, log });
  const { acceptance, guards, checkout } = verdictFamiliesOf({ verdictOf, guardsOf, state, scope, repoRoot, stateDir, byDeclaredIdentity });
  return { scope, log, repoRoot, byDeclaredIdentity, switches: families.switches, acceptance, guards, checkout };
}

type GateContext = ReturnType<typeof gateContextOf>;

function familyStateOf({ scope, env, stateDir, log }: { scope: string; env: Record<string, string | undefined>; stateDir: string; log: (line: string) => void; }): FamilyState {
  const store = verdictStoreOf({ file: join(stateDir, "acceptance-verdicts.json"), log });
  let ran = 0;
  return {
    scope, env, known: store.known, remember: store.remember,
    runsSpent: () => ran >= MAX_ACCEPTANCE_RUNS_PER_TICK, countRun: () => (ran += 1),
  };
}

function verdictStoreOf({ file, log }: { file: string; log: (line: string) => void; }): Pick<FamilyState, "known" | "remember"> {
  const remembered: Record<string, OrgSideVerdict> = readJsonObject(file);
  return {
    known: (key) => remembered[key],
    remember: (key, verdict, number) => {
      remembered[key] = verdict;
      const written = attempt(() => writeJsonObject(file, remembered));
      if (!written.ok) log(`acceptance-gate: COULD NOT REMEMBER the verdict of #${number} (${String((written.error as any)?.message ?? written.error).split("\n")[0].slice(0, 120)}) -- it is run again.\n`);
    },
  };
}

function verdictFamiliesOf({ verdictOf, guardsOf, state, scope, repoRoot, stateDir, byDeclaredIdentity }: { verdictOf?: (pr: any) => OrgSideVerdict; guardsOf?: (pr: any) => OrgSideVerdict; state: FamilyState; scope: string; repoRoot: string; stateDir: string; byDeclaredIdentity: (pr: any) => boolean; }) {
  const checkout = () => checkoutPullRequestMerge({ repoRoot, scratch: join(stateDir, "acceptance-checkouts") });
  const acceptance = verdictOf ?? familyOf({ state, family: "", deferredWhy: "acceptance is deferred to a later tick (the per-tick run limit)", produce: (pr) =>
    orgSideAcceptanceVerdict(pr, { byDeclaredIdentity, baseRepo: scope, checkout: checkout(), prepare: installPullRequestCheckout(), release: releasePullRequestCheckout({ repoRoot }) }) });
  const guards = guardsOf ?? familyOf({ state, family: "tree-wide-guards", deferredWhy: "tree-wide guards are deferred to a later tick (the per-tick run limit)", produce: (pr) =>
    treeWideGuardVerdict(pr, { eligible: (p) => orgSideAcceptanceEligibility(p, { byDeclaredIdentity, baseRepo: scope }), checkout: checkout(), prepare: installPullRequestCheckout(),
      discover: (cwd) => treeWideGuardFilesIn(cwd), run: (files, cwd) => runTreeWideGuards(files, cwd), release: releasePullRequestCheckout({ repoRoot }) }) });
  return { acceptance, guards, checkout };
}

function familyOf({ state, family, deferredWhy, produce }: { state: FamilyState; family: string; deferredWhy: string; produce: (pr: any) => OrgSideVerdict; }) {
  return (pr: any): OrgSideVerdict => {
    const key = `${state.scope}#${pr.number}@${pr.headRefOid}${family === "" ? "" : `:${family}`}`;
    const known = state.known(key);
    const knownVerdict = known !== undefined && (known.kind === "pass" || known.kind === "fail");
    if (knownVerdict) return known;
    return runFamily({ state, key, pr, deferredWhy, produce });
  };
}

function runFamily({ state, key, pr, deferredWhy, produce }: { state: FamilyState; key: string; pr: any; deferredWhy: string; produce: (pr: any) => OrgSideVerdict; }): OrgSideVerdict {
  if (state.runsSpent()) return { kind: "not-run", head: String(pr.headRefOid), lines: [], why: deferredWhy };
  if (allSlotsHeld(state.env)) return { kind: "not-run", head: String(pr.headRefOid), lines: [], why: "deferred to a later tick (every test suite slot on this host is held)" };
  state.countRun();
  const verdict = produce(pr);
  if (verdict.kind !== "not-run") state.remember(key, verdict, pr.number);
  return verdict;
}

function gateOfPr(pr: any, families: Families, ctx: GateContext) {
  if (!eligibleOf(pr, ctx).eligible) return null;
  if (families.shadowOwned) shadowOwnedOf(pr, ctx);
  if (families.shadowGuards) shadowOf(pr, ctx);
  if (families.shadowAcceptance) shadowAcceptanceOf(pr, ctx);
  return firstRefusalOf([...(families.acceptanceOn ? [ctx.acceptance(pr)] : []), ...(families.guardsOn ? [ctx.guards(pr)] : [])]);
}

function eligibleOf(pr: any, ctx: GateContext) {
  return orgSideAcceptanceEligibility(pr, { byDeclaredIdentity: ctx.byDeclaredIdentity, baseRepo: ctx.scope });
}

function shadowOf(pr: any, ctx: GateContext): void {
  const shadow = shadowGuardsVerdict(pr, { switches: ctx.switches, verdictOf: ctx.guards, job: guardSweepJobOf(newestPerName(pr?.statusCheckRollup ?? [])) });
  if (shadow.on) ctx.log(`outside-guards: SHADOW #${pr.number} ${shadow.verdict.kind} (${shadow.verdict.why}) beside the job's ${shadow.job ?? "unread"}: ${shadow.agreement}; blocks nothing.\n`);
}

function shadowOwnedOf(pr: any, ctx: GateContext): void {
  const shadow = shadowOwnedPathsVerdict(pr, { switches: ctx.switches, verdictOf: (p) => ownedPathsVerdict(p, { eligible: (q) => eligibleOf(q, ctx) }), job: ownedPathsJobOf(newestPerName(pr?.statusCheckRollup ?? [])) });
  if (shadow.on) ctx.log(`outside-ownedpaths: SHADOW #${pr.number} ${shadow.verdict.kind} (${shadow.verdict.why}) beside the job's ${shadow.job ?? "unread"}: ${shadow.agreement}; blocks nothing.\n`);
}

function shadowAcceptanceOf(pr: any, ctx: GateContext): void {
  const shadow = shadowAcceptanceVerdict(pr, { switches: ctx.switches, job: acceptanceJobOf(newestPerName(pr?.statusCheckRollup ?? [])), verdictOf: ctx.acceptance, byDeclaredIdentity: ctx.byDeclaredIdentity, baseRepo: ctx.scope,
    checkout: ctx.checkout(), prepare: installPullRequestCheckout(), release: releasePullRequestCheckout({ repoRoot: ctx.repoRoot }) });
  if (shadow.on) ctx.log(`outside-acceptance: SHADOW #${pr.number} ${shadow.verdict.kind} (${shadow.verdict.why}) beside the job's ${shadow.job ?? "unread"}: ${shadow.agreement}; blocks nothing.\n`);
}

/**
 * Whether every acceptance family is off: both switches off and no outside shadow on (agent-org#1580,
 * #1598, #1579). Then nothing is read, checked out or run, and `armable` is `unarmed`.
 *
 * @param readings the five on/off readings the gate's families were reduced to
 * @param readings.acceptanceOn the `A11IGN_PR_ACCEPTANCE_BY_GATE` reading
 * @param readings.guardsOn the `A11IGN_PR_TREE_WIDE_GUARDS_BY_GATE` reading
 * @param readings.shadowGuards the outside home's guard shadow
 * @param readings.shadowAcceptance the outside home's acceptance shadow
 * @param readings.shadowOwned the outside home's owned-paths shadow
 */
function everyFamilyOff({ acceptanceOn, guardsOn, shadowGuards, shadowAcceptance, shadowOwned }: { acceptanceOn: boolean; guardsOn: boolean; shadowGuards: boolean; shadowAcceptance: boolean; shadowOwned: boolean; }): boolean {
  const onFamily = acceptanceOn || guardsOn;
  const onShadow = shadowGuards || shadowAcceptance || shadowOwned;
  return !onFamily && !onShadow;
}

