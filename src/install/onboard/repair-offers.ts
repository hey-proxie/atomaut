/**
 * The doctor repairs onboard offers at its end: each one that is run, asking first for each repair that creates something, unless the profile is the consent.
 */
import type { RunnableRepair } from "../../plugins/manifest/doctor.types.ts";
import { isFixNeeded } from "../doctor/doctor-repair.ts";
import { messageOf } from "../doctor/doctor-repair/repair-makers.ts";
import type { Check } from "../doctor/rows/check-row.types.ts";
import { PromptCancelledError } from "../prompts/prompts.ts";
import type { Prompts } from "../prompts/prompts.types.ts";
import type { Consent, Offer, RepairOutcome, Stop } from "./repair-offers.types.ts";
import type { OnboardOptions, Session } from "./run-inputs.types.ts";

/**
 * Whether onboard runs a repair of this kind at all: one a person must make names its item and is not run.
 * @param repair the repair a row offers
 */
const isOffered = (repair: RunnableRepair): boolean => repair.creates !== undefined || repair.atOnboarding === true;

const offersOf = (checks: readonly Check[]): Offer[] => checks.filter(isFixNeeded).flatMap(({ name, repair }) =>
  (repair === undefined || repair.item !== undefined || !isOffered(repair) ? [] : { name, repair }));

/**
 * Runs the repair of each offer among `checks` that creates nothing, or whose creation `canCreate` gives, saying through `dependencies` what each did (HEY-8).
 * @param checks the doctor's checks, with the ones that need a fix among them
 * @param canCreate asks whether a repair that creates something may run
 * @param dependencies the session whose output says what each repair did
 */
export async function offerRepairs(checks: readonly Check[], canCreate: Consent, dependencies: Session): Promise<void> {
  for (const offer of offersOf(checks)) {
    if (offer.repair.creates === undefined || (await canCreate(offer.repair.creates))) await runOffer(offer, dependencies);
  }
}

/**
 * Runs the repair of an offer, saying through `dependencies` what it did, or why it could not: onboard goes on either way.
 * @param offer the row's name and the repair it offers
 * @param offer.name the row's name, said when the repair fails
 * @param offer.repair the repair to run
 * @param dependencies the session's dependencies
 */
async function runOffer({ name, repair }: Offer, dependencies: Session): Promise<void> {
  const result = await outcomeOf(repair);
  if (result.ok) dependencies.say.done(result.line);
  else dependencies.say.warning(`Could not repair ${name}`, result.line);
}

/**
 * Yes on a profile run, which `options` name, since the profile is the consent, as `doctor --fix` is; asked through `dependencies` of a person at a terminal; no otherwise.
 * @param options the command's options, which name the profile
 * @param dependencies the session whose prompts ask a person
 * @param onStop told when a person stops a question, so that nothing later asks them either
 */
export function consentOf(options: OnboardOptions, dependencies: Session, onStop: Stop = () => {}): Consent {
  if (options.profile !== undefined) return async () => true;
  return dependencies.interactive ? askingConsent(dependencies.prompts, onStop) : async () => false;
}

/** Asks each creation through `prompts`, yes by default. A person who stops a question (Ctrl-C, Esc) is asked nothing more, and `onStop` is told. */
function askingConsent(prompts: Prompts, onStop: Stop): Consent {
  let isStopped = false;
  return async (creates) => {
    if (isStopped) return false;
    const answer = await confirmedOrStopped(prompts, `Create ${creates}?`);
    isStopped = answer === null;
    if (isStopped) onStop();
    return answer === true;
  };
}

/** The answer to `message` asked through `prompts`, yes by default, or null when the person stopped the question. */
async function confirmedOrStopped(prompts: Prompts, message: string): Promise<boolean | null> {
  try {
    return await prompts.confirm({ message, initial: true });
  } catch (error) {
    if (error instanceof PromptCancelledError) return null;
    throw error;
  }
}

/**
 * What a repair said when it ran, or why it could not run.
 * @param repair the repair to run
 */
async function outcomeOf(repair: RunnableRepair): Promise<RepairOutcome> {
  try {
    return await repair.run();
  } catch (error) {
    return { ok: false, line: messageOf(error) };
  }
}
