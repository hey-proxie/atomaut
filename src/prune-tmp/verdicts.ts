/**
 * The classifier: one path in, one verdict and one reason out, from the authorities each one read. Every branch that cannot answer refuses.
 */
import { isSetAsideByBoard } from "../lib/state-files/set-aside.ts";
import { agedFamilyOf, familyOf, relativeUnder } from "./family-names.ts";
import { newestMtimeMs, statusOf } from "./entry-age-and-owner.ts";
import { ACTIVITY_WINDOW_MS, FIXTURE_WINDOW_MS, MS_PER_HOUR } from "./run-options.ts";
import type { Family, Authorities, Verdict } from "./index.types.ts";
import type { ColdnessTiming, OwnerRequest } from "./verdicts.types.ts";



/**
 * @param path the path refused
 * @param family the family the path is named as
 * @param reason why it is refused
 * @returns Verdict
 */
export const refuse = (path: string, family: Family["family"], reason: string): Verdict => ({ path, family, verdict: ("refuse" as const), reason });

/**
 * THE CLASSIFIER: one path in, one verdict and one REASON out.
 *
 * Every branch that cannot answer says so and refuses. There is deliberately no default that reads
 * "could not tell" as "safe to remove" -- that collapse is the defect `prune-worktrees.ts`'s
 * INCONCLUSIVE bucket exists for, and here it would be unrecoverable rather than merely wrong.
 *
 * The ORDER below decides which reason is printed and nothing else: every one of these refuses, so a path
 * that trips two is removed by neither. Self before held because "this is your own scratchpad" is the
 * more actionable sentence, and both before the pull request because they are true regardless of it.
 *
 * It answers for ANY path handed to it: one in neither family is a refusal naming the path as unrecognised, never a silent skip and never a removal.
 * @param absolutePath the path to classify
 * @param temporaryRoot the temp root the path is read under
 * @param authorities what each authority read
 * @returns Verdict
 */
export function classifyEntry(absolutePath: string, temporaryRoot: string, authorities: Authorities): Verdict {
  const relative = relativeUnder(absolutePath, temporaryRoot);
  if (relative === null) {
    return refuse(absolutePath, "unknown", `outside ${temporaryRoot} -- this tool removes nothing it did not walk`);
  }
  const family = familyWithAged(relative, authorities);
  if (family.family === "unknown") return unrecognisedVerdict(absolutePath);
  return sessionVerdict(absolutePath, family, authorities) ?? reviewVerdict(absolutePath, family, authorities)
    ?? ownerVerdict({ path: absolutePath, temporaryRoot, family, authorities }) ?? activityVerdict(absolutePath, family, authorities);
}

/**
 * The family a relative name is in, read as the aged family too when the authorities name a user whose entries it may sweep.
 * @param relative the path relative to the tmp root
 * @param authorities what each authority read
 */
function familyWithAged(relative: string, authorities: Authorities): Family {
  const named = familyOf(relative);
  return named.family === "unknown" && authorities.agedOwner !== undefined ? agedFamilyOf(relative) : named;
}

/**
 * @param path the path no family owns
 */
function unrecognisedVerdict(path: string): Verdict {
  return refuse(path, "unknown", "unrecognised: no family owns this name, so nothing here can say whether it is finished");
}

/**
 * The last authority, and the only one that can see a live session holding nothing open.
 * A tree this tool already began removing is finished at any age: the rename that marked it came after the age check. So is one the board's sweep set aside, which it judged before the rename.
 * A fixed sentence for a fixture or an aged entry tallies as ONE reason in the report rather than thousands of lines.
 * @param path the path being classified
 * @param family the family the path is named as
 * @param authorities what each authority read
 * @param authorities.now the time of the run, in milliseconds
 * @param authorities.windowMs how long a session path stays in use after its newest write, in milliseconds
 * @param authorities.fixtureWindowMs how long a test fixture stays in use after its newest write, in milliseconds
 * @param authorities.mtime reads the newest write time of a path
 * @returns Verdict */
function activityVerdict(path: string, family: Family, { now, windowMs = ACTIVITY_WINDOW_MS, fixtureWindowMs = FIXTURE_WINDOW_MS, mtime = newestMtimeMs }: Authorities): Verdict {
  const begun = begunRemoval(path, family);
  if (begun !== null) return { path, family: family.family, verdict: "remove", reason: begun };
  const newest = mtime(path);
  if (newest === "unknown") {
    return refuse(path, family.family, "its newest write time could not be read, so it is not known to be cold");
  }
  return coldnessVerdict(path, family, { ageMs: now - newest, window: family.family === "fixture" ? fixtureWindowMs : windowMs });
}

/** Why the removal of `path`, in `family`, has already begun, or `null` when it has not. */
function begunRemoval(path: string, family: Family): string | null {
  if (family.family === "doomed") return "a removal this tool began and did not finish";
  return family.family === "aged" && isSetAsideByBoard(path) ? "a removal the board's sweep began and did not finish" : null;
}

/**
 * @param path the path being classified
 * @param family the family the path is named as
 * @param timing how long ago the path was last written, and the window it is young within, in milliseconds
 * @param timing.ageMs how long ago the path was last written, in milliseconds
 * @param timing.window the window the path is young within, in milliseconds
 * @returns Verdict
 */
function coldnessVerdict(path: string, family: Family, timing: ColdnessTiming): Verdict {
  const { ageMs, window } = timing;
  if (ageMs < window) return refuse(path, family.family, youngReason(family, ageMs, window));
  return { path, family: family.family, verdict: "remove", reason: `${settledBecause(family)}, and nothing has written here for ${hoursText(ageMs)}h` };
}

/**
 * The reason a young path is refused with.
 * @param family the family the path is named as
 * @param ageMs how long ago the path was last written, in milliseconds
 * @param window the window the path is young within, in milliseconds
 * @returns string
 */
function youngReason(family: Family, ageMs: number, window: number): string {
  if (family.family === "fixture") return `a test fixture written less than ${hoursText(window)}h ago, so a test may still be using it`;
  if (family.family === "aged") return youngAgedReason(window);
  return `written ${hoursText(ageMs)}h ago, inside the ${hoursText(window)}h window -- a session may still be using it`;
}

/**
 * @param ms a duration, in milliseconds
 * @returns string
 */
function hoursText(ms: number): string {
  return (ms / MS_PER_HOUR).toFixed(1);
}

/**
 * The one sentence every young aged entry is refused with, so thousands of them tally as one line.
 * @param windowMs the window the entry is young within, in milliseconds
 * @returns string
 */
export function youngAgedReason(windowMs: number): string {
  return `written less than ${(windowMs / MS_PER_HOUR).toFixed(1)}h ago, so a run may still be using it`;
}

/**
 * @param family the family the path is named as
 * @returns string
 */
function settledBecause(family: Family): string {
  if (family.family === "review") return `pull request #${family.pr} is closed`;
  if (family.family === "aged") return "the agent user's own, and no process holds it";
  return family.family === "fixture" ? `a ${family.prefix}* test fixture no process holds` : "no live session claims it";
}

/**
 * The aged family's refusals for an entry that is not the sweeping user's, or sits on another filesystem than the root (a mount point: removing "its" files would delete the mounted filesystem's), or `null` when neither, or the path is not an aged one. An entry that cannot be read is refused, not assumed ours.
 * @param request the entry, the temp root, the family and what each authority read
 * @param request.path the entry
 * @param request.temporaryRoot the temp root whose filesystem the entry must be on
 * @param request.family the family the path is named as
 * @param request.authorities what each authority read: `agedOwner` is the user whose entries the aged family may sweep, and `owner` reads whose a path is and on which device
 * @returns Verdict | null
 */
function ownerVerdict(request: OwnerRequest): Verdict | null {
  const { path, temporaryRoot, family, authorities } = request;
  if (family.family !== "aged") return null;
  const { agedOwner, owner = statusOf } = authorities;
  const here = owner(path);
  const root = owner(temporaryRoot);
  if (here === "unknown" || root === "unknown") return refuse(path, family.family, "its owner and filesystem could not be read, so it is not known to be the agent user's");
  if (here.uid !== agedOwner) return refuse(path, family.family, `owned by uid ${here.uid}, not the agent user's ${agedOwner}: not this host's work to remove`);
  return here.dev === root.dev ? null : refuse(path, family.family, "a mount point: it is on another filesystem than the tmp root, and removing it would empty that filesystem");
}

/**
 * The pull request refusal, or `null` when the path is not a review leftover or its pull request is closed.
 * @param path the path being classified
 * @param family the family the path is named as
 * @param authorities what each authority read
 * @param authorities.openPrs the open pull request numbers, or `"unknown"`
 * @returns Verdict | null
 */
function reviewVerdict(path: string, family: Family, { openPrs }: Authorities): Verdict | null {
  if (family.family !== "review") return null;
  if (openPrs === "unknown") {
    return refuse(path, family.family,
      `the open pull request list could not be read, so #${family.pr} cannot be called closed`);
  }
  return openPrs.has(family.pr)
    ? refuse(path, family.family, `pull request #${family.pr} is OPEN -- this is somebody's current review`)
    : null;
}

/**
 * The two refusals that are about the path being SOMEBODY'S, or `null` when neither fires.
 * A session list carries no session uuid, and a live `claude` runs under the uuid it started with, not the one it writes, so a sweep keyed on whether a uuid is live deletes the live scratchpads and keeps the dead ones.
 * @param path the path being classified
 * @param family the family the path is named as
 * @param authorities what each authority read
 * @param authorities.held the paths a running process names, or `"unknown"`
 * @param authorities.selfSessions the sessions this process must never sweep
 * @returns Verdict | null
 */
function sessionVerdict(path: string, family: Family, { held, selfSessions }: Authorities): Verdict | null {
  if (family.family === "scratchpad" && selfSessions.has(family.session)) {
    return refuse(path, family.family,
      `this is the sweeping session's OWN scratchpad (CLAUDE_CODE_SESSION_ID=${family.session})`);
  }
  if (held === "unknown") {
    return refuse(path, family.family, "/proc could not be listed, so no process could be asked whether it holds this");
  }
  return held.has(path)
    ? refuse(path, family.family, "a running process holds this open, names it in its argv, or is standing in it")
    : null;
}
