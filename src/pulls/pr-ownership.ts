/**
 * IS THIS PULL REQUEST THE CLAIMANT'S? One answer, for the open lookup and the merged lookup alike (#3445).
 *
 * `claimFactsFrom` asked it twice and answered twice: the open lookup took a head equal to the claimed branch OR ending `-<row>`, the merged one only
 * the branch itself. #3390's work went to `a11ign/agent-org` as #134 on `agent/chairman-answered-3390`, merged at 11:19:39Z, and the claim named
 * `agent/a-needs-chairman-row-3390`: the merged release never fired, and the holder was nudged as idle 46 minutes later, a wake that re-reads a whole context to
 * say nothing.
 *
 * A LEAF, like `claim-stall.ts`, which calls it: it imports nothing from the gate.
 *
 * NOT A RUNG: the body's prose. #134's body names the row in a sentence after `Closes: none`, and a sentence is not a field.
 */
import { SESSION_PREFIX } from "../project/project-vocabulary.ts";
import type { Claim, OwnablePr } from "./pr-ownership.types.ts";

/** The rungs, in the order they are tried; `ownsPr` returns the first that matched. */
export const RUNGS = Object.freeze(["branch", "row-suffix", "title", "session-label"]);

/** A character that can sit inside a repository reference, so `x/a11ign#3390` is not read as `a11ign#3390`. */
const REFERENCE_CHAR = /[\w./-]/;

/**
 * The rung that says `pr` is the claimant's, or `null`. The property is "if and only if one rung says so", in either repository and in either lane.
 * What it does NOT decide: a merge dated before the claim is another instance's work, which is a question about TIME and stays with the caller.
 * The label names a session, not a row, so it counts only when the session holds a sole row (`soleHolder`).
 * @param claim @param {OwnablePr} pr @returns {typeof RUNGS[number] | null}
 */
export function ownsPr(claim: Claim, pr: OwnablePr): typeof RUNGS[number] | null {
  const head = pr.headRefName;
  if (head !== undefined && claim.branch !== null && head === claim.branch) return "branch";
  if (head !== undefined && head.endsWith(`-${claim.row}`)) return "row-suffix";
  if (claim.trackerRepo !== undefined && pr.title !== undefined && isTitleEndingWithReference(pr.title, `${claim.trackerRepo}#${claim.row}`)) return "title";
  if (claim.soleHolder === true && hasSessionLabel(pr, claim.session)) return "session-label";
  return null;
}

/**
 * @param pr the pull request whose labels are read
 * @param session the session whose label is looked for
 */
function hasSessionLabel(pr: OwnablePr, session: string): boolean {
  return (pr.labels ?? []).some((label) => String(typeof label === "string" ? label : label?.name) === `${SESSION_PREFIX}${session}`);
}

/**
 * Whether a title ENDS with `reference` (`owner/repo#n`), bare or in the parentheses both atomaut titles carry it in. The character before it must not
 * extend it (`x/a11ign/a11ign#3390` is another repository's), and "ends with" already refuses `#13390` for row 3390 because the reference carries its `#`.
 * @param title @param {string} reference @returns {boolean}
 */
function isTitleEndingWithReference(title: string, reference: string): boolean {
  const bare = title.trimEnd().replace(/\)$/, "");
  if (!bare.endsWith(reference)) return false;
  const before = bare.slice(0, bare.length - reference.length).slice(-1);
  return before === "" || !REFERENCE_CHAR.test(before);
}
