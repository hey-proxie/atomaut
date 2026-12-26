/**
 * The acceptance gate on unarmed pull requests (agent-org#1502, #1503): the org-side verdicts that decide which unarmed pull requests may be armed,
 * the outside shadows that record beside them, and the switches that turn each family on.
 */
import { join } from "node:path";
import { readJsonObject } from "../../../claim-stall/stall-causes-and-claim-readings.ts";
import { writeJsonObject } from "../../../claims/claim-stall.ts";
import { acceptanceGateOf, firstRefusalOf, treeWideGuardVerdict } from "../../pr-orders/pr-gate-readings.ts";
import { allSlotsHeld } from "../../../suite-slots/suite-slot-hold.ts";
import { treeWideGuardFilesIn, runTreeWideGuards, shadowGuardsVerdict, guardSweepJobOf, namedJobOf } from "../../../lib/guards/tree-wide-guard-org-side.ts";
import { isOutsideGuardsOn as outsideGuardsOn } from "../../../lib/guards/tree-wide-guard-org-side.ts";
import { ownedPathsVerdict, ownedPathsJobOf, shadowOwnedPathsVerdict } from "../../../ownership/owned-path-signoff.ts";
import { isOutsideOwnedPathsOn as outsideOwnedPathsOn } from "../../../ownership/owned-path-signoff.ts";
import { readFileSync } from "node:fs";
import { newestPerName } from "../../../ci/newest-check-run.ts";
import { decisionSwitchesPath, readSwitches } from "../../../decisions/decision-provider.ts";
import { HOME_SETTINGS } from "../../../project/project-config.ts";
import { printDiagnostic, processState } from "../../../routes/triage-provider.ts";
import { checkoutPullRequestMerge, orgSideAcceptanceEligibility, orgSideAcceptanceVerdict, installPullRequestCheckout, releasePullRequestCheckout, shadowAcceptanceVerdict } from "../../../specs/acceptance-commands.ts";
import { isOutsideAcceptanceOn as outsideAcceptanceOn } from "../../../specs/acceptance-commands.ts";
import { INSIDE, declaredIdentities, reviewTrustOf } from "../../../review/review-trust.ts";
import { REVIEWER_STATE_DIR } from "../../vocabulary.ts";
import { attempt } from "../../../lib/attempt.ts";
import type { OrgSideVerdict } from "../../../specs/acceptance-commands.types.ts";
import type { CheckRollupEntry, FamilyReadings, FamilyOfInput, FamilyState, FamilyStateInput, GateContext, GateContextInput, GateResult, GateSeams, Families, OutsideSwitchesReader, RunFamilyInput, VerdictFamiliesInput, VerdictStoreInput } from "./acceptance-gate-arming.types.ts";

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
export const acceptanceJobOf = (rollup: CheckRollupEntry[] | null | undefined): "pass" | "fail" | null => namedJobOf(rollup, "acceptance");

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
export function gateUnarmedOnAcceptance(unarmed: number[], { openPrs, scope, env: environment = process.env, declared = declaredIdentities(), verdictOf, guardsOf, stateDir: stateDirectory = REVIEWER_STATE_DIR, log = (line: string) => process.stderr.write(line), outsideSwitches = outsideSwitchesOfHome }: GateSeams): GateResult {
  if (unarmed.length === 0) return { armable: unarmed, withheld: [] };
  const families = familiesOf(environment, outsideSwitches);
  if (isEveryFamilyOff(families)) return { armable: unarmed, withheld: [] };
  const context = gateContextOf({ scope, env: environment, declared, stateDir: stateDirectory, log, verdictOf, guardsOf, families });
  const gated = acceptanceGateOf(unarmed, {
    prOf: (number) => openPrs.find((pr) => Number(pr.number) === number),
    gateOf: (pr) => gateOfPr(pr, families, context),
  });
  for (const { number, why } of gated.withheld) log(`acceptance-gate: #${number} is NOT armed -- ${why}.\n`);
  return gated;
}





function familiesOf(environment: Record<string, string | undefined>, outsideSwitches: OutsideSwitchesReader): Families {
  const isAcceptanceOn = environment[ACCEPTANCE_GATE_SWITCH_ENV] === "on";
  const isGuardsOn = environment[TREE_WIDE_GUARDS_SWITCH_ENV] === "on";
  const switches = outsideSwitches();
  return {
    acceptanceOn: isAcceptanceOn, guardsOn: isGuardsOn, switches,
    shadowGuards: !isGuardsOn && outsideGuardsOn(switches),
    shadowAcceptance: !isAcceptanceOn && outsideAcceptanceOn(switches),
    shadowOwned: outsideOwnedPathsOn(switches),
  };
}

function gateContextOf({ scope, env, declared, stateDir, log, verdictOf, guardsOf, families }: GateContextInput): GateContext {
  const repositoryRoot = env.A11IGN_ACCEPTANCE_REPO_ROOT ?? process.cwd();
  const isDeclaredIdentity = (pr: any) => reviewTrustOf(pr, declared) === INSIDE;
  const state = familyStateOf({ scope, env, stateDir, log });
  const { acceptance, guards, checkout } = verdictFamiliesOf({ verdictOf, guardsOf, state, scope, repoRoot: repositoryRoot, stateDir, byDeclaredIdentity: isDeclaredIdentity });
  return { scope, log, repoRoot: repositoryRoot, byDeclaredIdentity: isDeclaredIdentity, switches: families.switches, acceptance, guards, checkout };
}


function familyStateOf({ scope, env, stateDir, log }: FamilyStateInput): FamilyState {
  const store = verdictStoreOf({ file: join(stateDir, "acceptance-verdicts.json"), log });
  let ran = 0;
  return {
    scope, env, known: store.known, remember: store.remember,
    runsSpent: () => ran >= MAX_ACCEPTANCE_RUNS_PER_TICK, countRun: () => (ran += 1),
  };
}

function verdictStoreOf({ file, log }: VerdictStoreInput): Pick<FamilyState, "known" | "remember"> {
  const remembered: Record<string, OrgSideVerdict> = readJsonObject(file);
  return {
    known: (key) => remembered[key],
    remember: (key, verdict, number) => {
      remembered[key] = verdict;
      const written = attempt(() => writeJsonObject(file, remembered));
      if (!written.ok) log(`acceptance-gate: COULD NOT REMEMBER the verdict of #${number} (${String((written.error as any)?.message ?? written.error).split("\n", 1)[0].slice(0, 120)}) -- it is run again.\n`);
    },
  };
}

function verdictFamiliesOf({ verdictOf, guardsOf, state, scope, repoRoot, stateDir, byDeclaredIdentity }: VerdictFamiliesInput) {
  const checkout = () => checkoutPullRequestMerge({ repoRoot, scratch: join(stateDir, "acceptance-checkouts") });
  const acceptance = verdictOf ?? familyOf({ state, family: "", deferredWhy: "acceptance is deferred to a later tick (the per-tick run limit)", produce: (pr) =>
    orgSideAcceptanceVerdict(pr, { byDeclaredIdentity, baseRepo: scope, checkout: checkout(), prepare: installPullRequestCheckout(), release: releasePullRequestCheckout({ repoRoot }) }) });
  const guards = guardsOf ?? familyOf({ state, family: "tree-wide-guards", deferredWhy: "tree-wide guards are deferred to a later tick (the per-tick run limit)", produce: (pr) =>
    treeWideGuardVerdict(pr, { eligible: (p) => orgSideAcceptanceEligibility(p, { byDeclaredIdentity, baseRepo: scope }), checkout: checkout(), prepare: installPullRequestCheckout(),
      discover: (cwd) => treeWideGuardFilesIn(cwd), run: (files, cwd) => runTreeWideGuards(files, cwd), release: releasePullRequestCheckout({ repoRoot }) }) });
  return { acceptance, guards, checkout };
}

function familyOf({ state, family, deferredWhy, produce }: FamilyOfInput) {
  return (pr: any): OrgSideVerdict => {
    const key = `${state.scope}#${pr.number}@${pr.headRefOid}${family === "" ? "" : `:${family}`}`;
    const known = state.known(key);
    const isKnownVerdict = known !== undefined && (known.kind === "pass" || known.kind === "fail");
    if (isKnownVerdict) return known;
    return runFamily({ state, key, pr, deferredWhy, produce });
  };
}

function runFamily({ state, key, pr, deferredWhy, produce }: RunFamilyInput): OrgSideVerdict {
  if (state.runsSpent()) return { kind: "not-run", head: String(pr.headRefOid), lines: [], why: deferredWhy };
  if (allSlotsHeld(state.env)) return { kind: "not-run", head: String(pr.headRefOid), lines: [], why: "deferred to a later tick (every test suite slot on this host is held)" };
  state.countRun();
  const verdict = produce(pr);
  if (verdict.kind !== "not-run") state.remember(key, verdict, pr.number);
  return verdict;
}

function gateOfPr(pr: any, families: Families, context: GateContext) {
  if (!eligibleOf(pr, context).eligible) return null;
  if (families.shadowOwned) shadowOwnedOf(pr, context);
  if (families.shadowGuards) shadowOf(pr, context);
  if (families.shadowAcceptance) shadowAcceptanceOf(pr, context);
  return firstRefusalOf([...(families.acceptanceOn ? [context.acceptance(pr)] : []), ...(families.guardsOn ? [context.guards(pr)] : [])]);
}

function eligibleOf(pr: any, context: GateContext) {
  return orgSideAcceptanceEligibility(pr, { byDeclaredIdentity: context.byDeclaredIdentity, baseRepo: context.scope });
}

function shadowOf(pr: any, context: GateContext): void {
  const shadow = shadowGuardsVerdict(pr, { switches: context.switches, verdictOf: context.guards, job: guardSweepJobOf(newestPerName(pr?.statusCheckRollup ?? [])) });
  if (shadow.on) context.log(`outside-guards: SHADOW #${pr.number} ${shadow.verdict.kind} (${shadow.verdict.why}) beside the job's ${shadow.job ?? "unread"}: ${shadow.agreement}; blocks nothing.\n`);
}

function shadowOwnedOf(pr: any, context: GateContext): void {
  const shadow = shadowOwnedPathsVerdict(pr, { switches: context.switches, verdictOf: (p) => ownedPathsVerdict(p, { eligible: (q) => eligibleOf(q, context) }), job: ownedPathsJobOf(newestPerName(pr?.statusCheckRollup ?? [])) });
  if (shadow.on) context.log(`outside-ownedpaths: SHADOW #${pr.number} ${shadow.verdict.kind} (${shadow.verdict.why}) beside the job's ${shadow.job ?? "unread"}: ${shadow.agreement}; blocks nothing.\n`);
}

function shadowAcceptanceOf(pr: any, context: GateContext): void {
  const shadow = shadowAcceptanceVerdict(pr, { switches: context.switches, job: acceptanceJobOf(newestPerName(pr?.statusCheckRollup ?? [])) ?? undefined, verdictOf: context.acceptance, byDeclaredIdentity: context.byDeclaredIdentity, baseRepo: context.scope,
    checkout: context.checkout(), prepare: installPullRequestCheckout(), release: releasePullRequestCheckout({ repoRoot: context.repoRoot }) });
  if (shadow.on) context.log(`outside-acceptance: SHADOW #${pr.number} ${shadow.verdict.kind} (${shadow.verdict.why}) beside the job's ${shadow.job ?? "unread"}: ${shadow.agreement}; blocks nothing.\n`);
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
function isEveryFamilyOff({ acceptanceOn, guardsOn, shadowGuards, shadowAcceptance, shadowOwned }: FamilyReadings): boolean {
  const onFamily = acceptanceOn || guardsOn;
  const onShadow = shadowGuards || shadowAcceptance || shadowOwned;
  return !onFamily && !onShadow;
}

