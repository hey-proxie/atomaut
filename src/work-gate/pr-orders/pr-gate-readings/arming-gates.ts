/**
 * The org-side verdicts that decide whether a pull request may be armed: the acceptance family withholds arming unless it passed at the head,
 * the tree-wide guards build their own verdict from a checkout, and `firstRefusalOf` folds the families into one.
 */
import type { OrgSideVerdict } from "../../../specs/acceptance-commands.types.ts";

/**
 * agent-org#1502 (ADR 0045 cut c, plan a11ign#928 section 6 decision 1): THE ORG-SIDE ACCEPTANCE VERDICT GATES ARMING.
 *
 * Of the pull requests the gate would arm, the ones the org runs acceptance for (`gateOf` answers non-null: same-repository `agent/*` branches by a
 * declared identity, and nothing else) are armable ONLY on a verdict that is `pass` AT THE HEAD THE PULL REQUEST IS NOW AT. A `fail`, a `not-run`, a
 * verdict for another head and a pull request that was not read are all WITHHELD, with why: an unread verdict is not a pass, which is the rule
 * `armDecision` applies to unreadable labels. A pull request `gateOf` answers null for is returned armable and untouched, because the org has not
 * said anything about it and this gate only ever REFUSES what the org ran; whether an outside pull request is armed is ADR 0045 D4's, by hand.
 *
 * PURE: `gateOf` is what runs (or fetches a cached) verdict, and is called once per pull request that is in `unarmed`.
 *
 * @param unarmed the pull requests still unarmed
 * @param seams the pull request lookup and the verdict source
 * @param seams.prOf the pull request with this number, or nothing when the list lacks it
 * @param seams.gateOf the org-side verdict for a pull request, or null when the org runs none
 * @returns `armable` and `withheld` partition `unarmed`, each in the order given
 */
export function acceptanceGateOf(unarmed: number[], { prOf, gateOf }: {
  prOf: (number: number) => { headRefOid?: unknown; } | null | undefined; gateOf: (pr: any) => OrgSideVerdict | null;
}): { armable: number[]; withheld: { number: number; why: string; }[]; } {
  const armable: number[] = [];
  const withheld: { number: number; why: string; }[] = [];
  for (const number of unarmed) {
    const decision = armingDecisionOf(number, prOf, gateOf);
    if (decision.armable) armable.push(number);
    else withheld.push({ number, why: decision.why });
  }
  return { armable, withheld };
}

type ArmingDecision = { armable: true; } | { armable: false; why: string; };

function armingDecisionOf(number: number, prOf: (number: number) => { headRefOid?: unknown; } | null | undefined, gateOf: (pr: any) => OrgSideVerdict | null): ArmingDecision {
  const pr = prOf(number);
  if (pr === null || pr === undefined) return { armable: false, why: "the pull request was not in the list the gate read, so whether the org runs its acceptance is unknown" };
  return verdictDecisionOf(pr, gateOf(pr));
}

function verdictDecisionOf(pr: { headRefOid?: unknown; }, verdict: OrgSideVerdict | null): ArmingDecision {
  if (verdict === null) return { armable: true };
  if (verdict.kind === "pass" && verdict.head !== null && verdict.head === pr.headRefOid) return { armable: true };
  if (verdict.kind === "pass") return { armable: false, why: `its acceptance passed at ${String(verdict.head).slice(0, 8)}, not at the head it is at now` };
  const failing = verdict.lines.find((line) => /REFUSED|FAIL|MISSING|exit/i.test(line));
  return { armable: false, why: `${verdict.why}${failing === undefined ? "" : `: ${failing.slice(0, 200)}`}` };
}

type TreeWideGuardSeams = {
  eligible: (pr: any) => { eligible: true; } | { eligible: false; reason: string; };
  checkout: (head: string, number: number) => string; prepare?: (cwd: string) => void; discover: (cwd: string) => string[];
  run: (files: string[], cwd: string) => { ok: boolean; lines: string[]; ran: number; timedOut: boolean; }; release?: (cwd: string) => void;
};

/**
 * agent-org#1503 (ADR 0045 cut c, the `guardSweep` family): THE ORG-SIDE VERDICT OF A PULL REQUEST'S TREE-WIDE GUARDS. The same four-part eligibility as the
 * acceptance family (`eligible` is `orgSideAcceptanceEligibility` bound, INJECTED so this file takes only its type), the same merge-ref checkout and the same
 * verdict shape, so `acceptanceGateOf` arms on either with no second path. What it runs is `discover(cwd)`: the checkout's own guards, which declare their
 * membership by the marker (`lib/tree-wide-guard.ts`). THE FLOOR IS ONE: a discovery that finds nothing is `not-run` and says so, because a tree whose
 * marker was renamed would otherwise read `pass` over zero guards, which is the vacuity the sweep's `--min=1` existed to refuse. As in the acceptance
 * family, a checkout that cannot be made or prepared, and a run that timed out, are `not-run`: they say nothing about the pull request.
 *
 * PURE over its seams: an ineligible pull request makes no checkout and runs nothing.
 * @param pr the pull request to verify
 * @param seams the steps the verdict is built from
 * @param seams.eligible whether the org runs its guards on this pull request, and why not
 * @param seams.checkout the path of a checkout at this head, made for this number
 * @param seams.prepare readies the checkout before any guard is listed
 * @param seams.discover lists the guard files declared in the checkout
 * @param seams.run runs the guard files and reports their result
 * @param seams.release gives the checkout back when the verdict is made
 */
export function treeWideGuardVerdict(pr: any, seams: TreeWideGuardSeams): OrgSideVerdict {
  const { eligible } = seams;
  const refused = eligible(pr);
  return refused.eligible ? headVerdict(pr, seams) : notRun(null, `tree-wide guards not run on the org side: ${refused.reason}`);
}

function headVerdict(pr: any, seams: TreeWideGuardSeams): OrgSideVerdict {
  const head = prHeadOf(pr);
  const number = Number(pr?.number);
  if (head === null || !Number.isInteger(number)) return notRun(head, "tree-wide guards not run: the pull request's head or number was not read");
  return checkedOutVerdict(head, number, seams);
}

function checkedOutVerdict(head: string, number: number, seams: TreeWideGuardSeams): OrgSideVerdict {
  const short = head.slice(0, 8);
  const { checkout } = seams;
  const checkedOut = valueOrError(() => checkout(head, number));
  if ("error" in checkedOut) return notRun(head, `tree-wide guards not run: no checkout at ${short} (${failureReason(checkedOut.error)})`);
  return guardedVerdict({ head, short, cwd: checkedOut.value, seams });
}

function guardedVerdict({ head, short, cwd, seams }: { head: string; short: string; cwd: string; seams: TreeWideGuardSeams; }): OrgSideVerdict {
  const { release = () => {} } = seams;
  try {
    return guardsVerdict({ head, short, cwd, seams });
  } finally {
    release(cwd);
  }
}

function guardsVerdict({ head, short, cwd, seams }: { head: string; short: string; cwd: string; seams: TreeWideGuardSeams; }): OrgSideVerdict {
  const { prepare = () => {}, discover, run } = seams;
  const prepared = valueOrError(() => prepare(cwd));
  if ("error" in prepared) return notRun(head, `tree-wide guards not run: the checkout at ${short} could not be prepared (${failureReason(prepared.error)})`);
  const listed = valueOrError(() => discover(cwd));
  if ("error" in listed) return notRun(head, `tree-wide guards not run: the guards could not be listed at ${short} (${failureReason(listed.error)})`);
  if (listed.value.length === 0) return notRun(head, `tree-wide guards not run: no test file at ${short} declares itself one (the floor is 1), so a pass here would be over nothing`);
  return ranVerdict({ head, short, files: listed.value, cwd, run });
}

function ranVerdict({ head, short, files, cwd, run }: { head: string; short: string; files: string[]; cwd: string; run: TreeWideGuardSeams["run"]; }): OrgSideVerdict {
  const result = run(files, cwd);
  if (result.timedOut) return { kind: "not-run", head, lines: result.lines, why: `tree-wide guards not run to an end at ${short}: the run timed out` };
  return { kind: result.ok ? "pass" : "fail", head, lines: result.lines,
    why: result.ok ? `${files.length} tree-wide guard file(s) passed at ${short} (${result.ran} tests)` : `tree-wide guards FAILED at ${short} (${files.length} file(s))` };
}

function notRun(head: string | null, why: string): OrgSideVerdict {
  return { kind: "not-run", head, lines: [], why };
}

function valueOrError<T>(step: () => T): { value: T; } | { error: unknown; } {
  try {
    return { value: step() };
  } catch (error) {
    return { error };
  }
}

function failureReason(error: unknown): string {
  return String((error as Error)?.message ?? error).split("\n")[0].slice(0, 160);
}

/**
 * The pull request's head OID when it reads as a non-empty string, `null` otherwise -- the tree-wide guards need a head to check out.
 * @param pr the pull request whose head OID is read
 */
function prHeadOf(pr: any): string | null {
  return typeof pr?.headRefOid === "string" && pr.headRefOid !== "" ? pr.headRefOid : null;
}

/**
 * agent-org#1503: TWO FAMILIES GATE ONE ARMING, so the verdict `acceptanceGateOf` reads is the first that is not a `pass`, and a `pass` only when every
 * family passed AT THE SAME HEAD. A family that was switched off is simply not in the list; an empty list is no verdict (`null`: the org said nothing).
 * @param verdicts the verdicts of the org-side families that ran
 */
export function firstRefusalOf(verdicts: OrgSideVerdict[]): OrgSideVerdict | null {
  if (verdicts.length === 0) return null;
  const refusal = verdicts.find((verdict) => verdict.kind !== "pass");
  if (refusal !== undefined) return refusal;
  const heads = new Set(verdicts.map((verdict) => verdict.head));
  if (heads.size !== 1) return { kind: "not-run", head: null, lines: [], why: "the org-side families passed at different heads" };
  return verdicts[0];
}
