// @ts-check
/** What the holder of a share is told on stderr that it was granted. */
import { gigabytes } from "../budget.ts";
import { JOBS_ENV } from "../budget-arguments.ts";
import type { Capping, Told } from "../budget-command.types.ts";
import type { Ask, Share } from "../index.types.ts";
import { capOf } from "../leased-command/command-cap.ts";

/** A share that no cap is said for, as one `acquire` takes. */
const UNCAPPED: Capping = { isCapped: false };

/** What a lease booked at less than it may use (`bookedBytes` under `memoryBytes`), taken for `ask`, is told: what it may use, that it is stopped past its cap when it `isCapped`, and, for one that named no memory and has a scope (`goesBack`), that what it does not use goes back; for one booked at all of it, nothing but that it is stopped past that, when its `isLimitBooked` (HEY-446, HEY-525, HEY-560). PURE. */
const bookedWords = ({ memoryBytes, bookedBytes, isLimitBooked }: Share, ask: Ask, { isCapped, goesBack }: Capping): string => {
  if (bookedBytes === undefined) return isLimitBooked === true && isCapped ? " (stopped past what it booked)" : "";
  const cap = isLimitBooked === true ? memoryBytes : capOf(memoryBytes);
  const stopped = isCapped ? `, stopped past ${gigabytes(cap)}` : "";
  if (ask.memoryBytes !== undefined) return ` (${gigabytes(memoryBytes)} named; booked at its measured peak${stopped})`;
  const back = goesBack === true ? "; what it does not use goes back" : "";
  return ` (no --memory named: may use ${gigabytes(memoryBytes)}${stopped}${back})`;
};

/** What the `share` granted for what `ask` names, `capping` saying whether it is held to a cap: its `jobs` and `memoryBytes`, and when fewer jobs than it declared are granted, how many it asked and either, on a `coreCut`, the cores that were free (HEY-306) or what each job takes, so the command knows the number it may use (HEY-246). PURE. */
export function shareWords(share: Share, ask: Ask, capping: Capping = UNCAPPED): string {
  const { jobs, coreCut, workers } = share;
  if (workers !== undefined) return wideWords(share, workers, { ask, capping });
  const booked = share.bookedBytes ?? share.memoryBytes;
  const granted = `budget: ${jobs} jobs, ${gigabytes(booked)} for ${ask.name}${bookedWords(share, ask, capping)}`;
  if (ask.elastic === true) return `${granted} (elastic: ask again with atomaut budget share --running=<n>)`;
  if (ask.jobs === undefined || jobs >= ask.jobs) return granted;
  if (coreCut === true) return `${granted} (${ask.jobs} asked; ${jobs} core${jobs === 1 ? "" : "s"} free: start at most $${JOBS_ENV})`;
  const each = (ask.memoryBytes === undefined ? share.memoryBytes : booked) / jobs;
  return `${granted} (${ask.jobs} asked; memory fits ${jobs} at ${gigabytes(each)} each: start at most $` + JOBS_ENV + ')';
}

/** What a wide `share` of `workers` granted for the `ask` says: the cores it has now and the jobs it starts, `capping` saying whether it is held to a cap (HEY-528). PURE. */
function wideWords(share: Share, workers: number, { ask, capping }: Told): string {
  const { jobs } = share;
  const asked = ask.jobs === undefined || workers >= ask.jobs ? "" : ` of ${ask.jobs} asked, as many as memory fits`;
  const granted = `budget: ${jobs} core${jobs === 1 ? "" : "s"} now of ${workers}, ${gigabytes(share.bookedBytes ?? share.memoryBytes)} for ${ask.name}${bookedWords(share, ask, capping)}`;
  return `${granted} (starts ${workers} jobs${asked}; the board gives it more cores as they come free)`;
}

/** Whether `ask` named how many cores, or is one process's or a suite's, whose own rules say what is given back. PURE. */
const isSizedByRule = (ask: Ask): boolean => isCounted(ask) || ask.single === true || ask.suite === true;

/** Whether `ask` said how many cores, by its `jobs` or `minJobs`. PURE. */
const isCounted = ({ jobs, minJobs }: Ask): boolean => jobs !== undefined || minJobs !== undefined;

/** Which kind of lease the grant of `ask` is, for one that named no cores: it gives them back to an ask that waits, or keeps them (HEY-655). Nothing for any other. PURE. */
export function givesBackWords(ask: Ask): string | null {
  if (isSizedByRule(ask)) return null;
  if (ask.detached === true) return "budget: these cores are kept until release: a lease of budget acquire gives none back to an ask that waits";
  if (ask.runsBreakCheck === true) return "budget: these cores are kept: a command that runs break-check gives none back to an ask that waits";
  return "budget: no --jobs named, so cores may go back to an ask that waits; --jobs keeps them, and so do budget acquire and a command that runs break-check";
}

/** Why the command read as `oneProcess` was given one core, and what asks for more; nothing for a command not read as one. PURE. */
export const oneCoreWords = (oneProcess: string | undefined): string =>
  oneProcess === undefined ? "" : ` (${oneProcess} runs one process at a time, so it has one core: pass --jobs=<n> for more)`;
