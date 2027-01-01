/**
 * What the queue does next (HEY-643), read from the log and the code host and from nothing else, so that a restart changes no answer. A failed group is split: each change is tested alone, then each pair, on the current base, until one change is to blame. A change is returned for failing alone on a base from outside only once that base passes by itself. PURE.
 */
import { baseCandidate, candidateOf, isOutsideBase } from "./candidate.ts";
import { nextGroup, withDependencies } from "./groups.ts";
import type { Action, Candidate, Cell, Entry, Facts, Failed, Member, Part, Purpose, Unfinished } from "./simulator.types.ts";
import { verdictOf } from "./verdict.ts";

const IDLE: Action = { kind: "idle" };

/** The one thing to do next, by `facts`. PURE. */
export function decide(facts: Facts): Action {
  const open = openLanding(facts.log);
  if (open !== null) return { kind: "close", id: open };
  const group = nextGroup(facts);
  return group.length === 0 ? IDLE : onGroup(facts, candidateOf(facts.world, group));
}

/** The landing that `log` says was begun and never closed, if one was. PURE. */
function openLanding(log: readonly Entry[]): string | null {
  const last = log.findLast((entry) => ["landing", "landed", "refused"].includes(entry.kind));
  return last?.kind === "landing" ? last.id : null;
}

/** Land the group `candidate`, test it, or find who of it to blame, by `facts`. PURE. */
function onGroup(facts: Facts, candidate: Candidate): Action {
  const verdict = verdictOf(facts.log, candidate, facts.required);
  if (verdict.kind === "passed") return { kind: "land", id: candidate.id };
  if (verdict.kind !== "failed") return unfinished(candidate, verdict, "group");
  const [first, ...more] = candidate.members;
  return more.length === 0 ? blame(facts, { candidate, blamed: first, others: [] }, verdict) : isolate(facts, candidate, verdict);
}

/** Run what `candidate` still lacks for `purpose`, or stop it when `verdict` says the runner is broken. PURE. */
function unfinished(candidate: Candidate, verdict: Unfinished, purpose: Purpose): Action {
  if (verdict.kind === "broken") return { kind: "record", decision: { kind: "stopped", candidate, cause: verdict.cause } };
  return { kind: "run", candidate, cells: verdict.cells, purpose };
}

/** The next step, by `facts`, in finding who made the group `failed` fail with `verdict`. When every part passes, the last change fails only with the rest. PURE. */
function isolate(facts: Facts, failed: Candidate, verdict: Failed): Action {
  for (const part of partsOf(facts, failed)) {
    const action = onPart(facts, part);
    if (action !== null) return action;
  }
  const others = failed.members.slice(0, -1).map(({ number }) => number);
  return returned(facts, { candidate: failed, blamed: failed.members.at(-1) as Member, others }, verdict);
}

/** What `part` calls for by `facts`, or null when it passed and so blames nothing. PURE. */
function onPart(facts: Facts, part: Part): Action | null {
  const verdict = verdictOf(facts.log, part.candidate, facts.required);
  if (verdict.kind === "failed") return blame(facts, part, verdict);
  return verdict.kind === "passed" ? null : unfinished(part.candidate, verdict, "part");
}

/** Each change of the group `failed` alone, then each pair, both with what they depend on in `world`. The later of a pair is the one to blame. PURE. */
function partsOf({ world }: Facts, failed: Candidate): Part[] {
  const group = failed.members.map(({ number }) => number);
  const part = (numbers: readonly number[]): Part => {
    const candidate = candidateOf(world, withDependencies(world, group, numbers));
    const blamed = failed.members.find((member) => member.number === numbers.at(-1)) as Member;
    const others = numbers.length === 1 ? [] : candidate.members.map(({ number }) => number).filter((number) => number !== blamed.number);
    return { candidate, blamed, others };
  };
  const alone = group.map((number) => part([number]));
  const pairs = group.flatMap((one, index) => group.slice(index + 1).map((other) => part([one, other])));
  return [...alone, ...pairs];
}

/** Return the change of `part`, which failed with `verdict`, unless it failed alone on a base from outside that `facts` do not yet clear: the base is tested first. PURE. */
function blame(facts: Facts, part: Part, verdict: Failed): Action {
  const { candidate, others } = part;
  if (others.length > 0 || !isOutsideBase(facts.world, candidate.base)) return returned(facts, part, verdict);
  const base = baseCandidate(candidate);
  const own = verdictOf(facts.log, base, facts.required);
  if (own.kind === "incomplete") return unfinished(base, own, "part");
  return own.kind === "broken" ? unfinished(candidate, own, "part") : returned(facts, part, verdict);
}

/** Send the change `blamed` back to its worker: the `candidate` that showed it, the `others` it needs to fail, the failing check of `verdict` and the command of the `required` cell that repeats it. PURE. */
function returned({ required }: Facts, { candidate, blamed, others }: Part, verdict: Failed): Action {
  const { check, platform, test } = verdict;
  const { command } = required.find((cell) => cell.check === check && cell.platform === platform) as Cell;
  const merges = candidate.members.map(({ head }) => `git merge --no-ff ${head}`);
  const repeat = [`git checkout ${candidate.base}`, ...merges, command].join(" && ");
  return { kind: "record", decision: { kind: "returned", member: blamed, evidence: { candidate, check, platform, test, with: others, repeat } } };
}
