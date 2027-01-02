// @ts-check
/**
 * Closing what is proven (HEY-675): the dismissal a person's `filing_dismiss` writes, with the run, the verdict and the proof. It is recorded first, so that every note triage closed can be opened again.
 */
import { REASON_CHARS } from "../../../board-filing/route/dismiss.ts";
import { record } from "../../../queue-store/triage-record.ts";
import type { Proof } from "../../triage.types.ts";
import type { Acting, Step } from "../act.types.ts";
import { toClose } from "../pending.ts";
import type { Standing } from "../standing.types.ts";
import { isStillWhole } from "../still-whole.ts";
import { errorOf } from "./answer.ts";

/** What `proof` shows that a note no longer holds, in a few words. */
export const proofWords = (proof: Proof | undefined): string => {
  if (proof === undefined) return "no proof";
  return "pull" in proof ? proof.pull : `${proof.repository} ${proof.path}:${proof.line}`;
};

/** The dismissal's one line: which run, by `at`, what its `verdict` was and what shows it. */
const reasonOf = ({ kept: { at, verdict } }: Standing): string =>
  `triage ${new Date(at).toISOString()}: ${verdict.verdict}, ${proofWords(verdict.proof)}`.replaceAll(/\s+/g, " ").slice(0, REASON_CHARS);

export const actOnClosing: Step = async (acting, { standing }) => {
  for (const member of toClose(standing, acting.dependencies.now())) {
    if (acting.hold.ask()) return;
    await closeOne(acting, member);
  }
};

async function closeOne({ dependencies, acted, failures }: Acting, member: Standing): Promise<void> {
  const { stateDir, now, post } = dependencies;
  const { kept } = member;
  if (!isStillWhole(stateDir, [member])) return;
  const closed = { at: now(), reason: reasonOf(member) };
  await record.saveVerdicts({ stateDir }, [{ ...kept, closed }]);
  const [status, answer] = await post("/api/filings/dismiss", { id: kept.id, reason: closed.reason });
  if (status === 200) return void acted.closed.push(kept.id);
  await record.saveVerdicts({ stateDir }, [kept]);
  failures.push(`${kept.id} was not closed: ${errorOf(answer)}`);
}
