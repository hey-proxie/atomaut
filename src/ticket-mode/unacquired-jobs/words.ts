/** What `pr`, `follow_pr`, the needs-you item and the log say of a run held for a machine (HEY-394). PURE. */
import { triesByJob } from "./job-tries.ts";
import { MAX_TRIES } from "./judge.ts";
import type { UnacquiredRecord } from "./store.types.ts";

const clock = (ms: number): string => `${new Date(ms).toISOString().slice(11, 16)}Z`;
const machine = ({ mac }: UnacquiredRecord): string => (mac ? "a Mac" : "a machine");

/** The sentences of `records`, joined, or null for none. */
export function waitSentences(records: readonly UnacquiredRecord[]): string | null {
  const said = records.map(waitSentence).filter((sentence): sentence is string => sentence !== null);
  return said.length === 0 ? null : said.join("; ");
}

/** The sentence for the run of `record`, or null when there is nothing to say of it. */
export function waitSentence(record: UnacquiredRecord): string | null {
  const { view, refused } = record;
  if (view === null) return null;
  if (view.state !== "spent") {
    const when = view.state === "waiting" ? "next" : "asked";
    return `waits for ${machine(record)} from GitHub, try ${view.try} of ${MAX_TRIES}, ${when} at ${clock(view.at)}`;
  }
  const why = refused === undefined ? "" : `; the last rerun was refused: ${refused.why}`;
  return `GitHub gave no ${record.mac ? "Mac" : "machine"} for ${spentJobs(record).join(", ")} in ${MAX_TRIES} tries, the last at ${clock(view.at)}${why}`;
}

/** The jobs of `record` that used their tries; all it names when its counts by job say none did, as after a roll back to a release that raises only the run's. */
function spentJobs(record: UnacquiredRecord): readonly string[] {
  const counts = triesByJob(record);
  const spent = record.jobs.filter((name) => (counts[name] ?? 0) >= MAX_TRIES);
  return spent.length === 0 ? record.jobs : spent;
}
