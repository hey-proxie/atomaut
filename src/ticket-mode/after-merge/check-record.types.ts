// @ts-check
import type { WaitsFor } from "./due/wait-event.types.ts";
import type { Watch } from "./observe/watch-model.types.ts";
import type { CheckWork } from "./work.types.ts";

/**
 * The shape of a check as the After-merge checks file holds it: who runs it, its state and what closed it, and the fields the board and the verifier runs add as they watch and read it.
 */

/** Who runs a check: the board, which watches for what the check names; an agent, in a verifier run after release; a follow-up ticket, which does the work a verifier run would need first; or a person, under Needs you, for an item of the escalation list. */
export type Runner = "board" | "agent" | "ticket" | "person";
/** A runner as a record on disk may hold it: `session` is no runner any more, since the person's session may read results as anyone can, and a record written before keeps it until the migration rewrites the record. */
export type RecordedRunner = Runner | "session";
/** Who closed a check: the board, a verifier run, a person on the ticket board, or, on an older record, the person's session. */
export type Closer = Exclude<RecordedRunner, "ticket">;
export type CheckResult = "passed" | "failed" | "superseded";

export type CheckState = "open" | CheckResult;

export type CheckRecord = Readonly<{
  id: string;
  key: string;
  url: string | null;
  line: string;
  /** Who the line names to run it, read by `ownerOf` when the record was made; null when it names no one. */
  owner: string | null;
  runner: RecordedRunner;
  /** Why no verifier run holds an open `agent` check, as the last sweep found it (HEY-25): no place is free, or its change is not installed. Absent while a run holds it, or while it waits on something its own fields say. */
  waitingFor?: "run" | "release";
  /** The escalation item (A11-257) a person check is on, as the plan's `## After-merge checks` section names it. */
  escalation?: string;
  /** What the board watches for to pass or fail the check by itself, as the plan names it (`observe/`): the spec, when the board began to watch, and what it had read since. */
  observe?: Watch;
  /** What would close the check, in one line, as the plan says; not the evidence it was closed with, which is `result`. */
  evidence?: string;
  /** Why the board handed its own check to a verifier run (A11-302): its window closed without it seeing what the check names, or it could not read the source. Absent for a check that was an agent's from the plan. */
  handedOff?: string;
  /** The verifier run that checks an `agent` check (A11-302): the writer run's id once it is queued, and how many runs have been queued for it. */
  verifier?: Readonly<{ run: string | null; tries: number }>;
  /** How long after its release the check may first be run (A11-361), in milliseconds: the plan's `Window:` for an `agent` check. Absent when the plan gave none, and the line's own words are read instead (`window.ts`). */
  windowMs?: number;
  /** When the check is due (A11-361): its delay after the change was first read as installed. Until then it is shown as due and given to no verifier run. Absent while the change is not installed, or when the check has no delay. Also set when a verifier run said to read the check again (HEY-220). */
  dueAt?: number;
  /** How many times a verifier run said to read the check again, and why the last did (HEY-220), or how many times a person parked it and why (HEY-493, with `who` when they said). Absent until then. `woke` holds each event that has made the check due early, so none does twice (HEY-469). */
  readAgain?: Readonly<{ times: number; why: string; woke?: readonly string[]; who?: string }>;
  /** What the last `read-again` said the check waits for (HEY-469): it is due once that has happened, and at `dueAt` at the latest. */
  waitsFor?: WaitsFor;
  /** The last time an operator made the check due with `check_now`, and who when the call said (HEY-469). */
  calledNow?: Readonly<{ at: number; who?: string }>;
  /** What a verifier run said this host lacks (A11-361): the capability, in the run's words, a check that cannot run here parks on. It stays open, fails nothing and files no ticket of its own: one ticket is filed for each capability (`request`, the writer run, or null for none), and a runner that has it takes the check (`routedTo`). A routed check with no try left is closed failed with no result (`spent-tries.ts`). */
  needs?: Readonly<{ capability: string; why: string; request?: string; routedTo?: string }>;
  /** The capability whose ticket request found nothing to file and named none (HEY-555), and why: the check went back to a verifier run, and fails if that run lacks the same thing. */
  declinedNeed?: Readonly<{ capability: string; reason: string }>;
  /** The work a check needs before a verifier run can read it (HEY-470), and where its ticket stands. */
  work?: CheckWork;
  /** How many migration passes (A11-302) have been queued for a check still on the retired runner: after two, the board gives it to an agent. */
  migrating?: Readonly<{ tries: number }>;
  /** What the one-time migration (A11-302) did to the record: the runner it was read as, and when. */
  migrated?: Readonly<{ from: RecordedRunner | "unnamed"; at: number }>;
  /** When the check was listed: its run's finish, or the sweep that copied it when the run has none. */
  listedAt: number;
  /** When the check was shown to the person: the first sweep that listed it under Needs you. A record written before A11-302 may hold the time the session's queue listed it. Absent while it has not been shown. */
  sentAt?: number;
  /** When a Needs-you check fell overdue, once (7 days after it was shown). Absent while it is not overdue. */
  overdueAt?: number;
  state: CheckState;
  /** The one line of evidence a pass or a fail was closed with, or the reason a check was superseded. */
  result?: string;
  closedBy?: Closer;
  /** The name a close through the route gave for who ran the check (HEY-491). */
  closedWho?: string;
  closedAt?: number;
  /** True on a check the board closed failed because its verifier runs gave no result (HEY-328): nobody saw the line not hold, and its follow-up says so. */
  noResult?: true;
  /** True once the close is posted on the ticket, or while it is being posted; false when the tracker cannot post it. Absent while it is still to be posted. */
  posted?: boolean;
  /** A failed check's follow-up, once filed: the writer request it was filed by. Absent while it is undecided, and when none is filed. */
  followUp?: string;
  /** True once a failed check's follow-up is decided as none. The file and the answers write it as `followUp: null` (`follow-up.ts`). */
  hasNoFollowUp?: true;
}>;

/** What `after-merge-checks.json` holds: each check by its id. */
export type ChecksFile = Readonly<{ checks: Readonly<Record<string, CheckRecord>> }>;
