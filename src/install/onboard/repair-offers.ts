/**
 * The doctor repairs onboard offers at its end: each one that is run, asking first for each repair that creates something, unless the profile is the consent.
 */
import type { RunnableRepair } from "../../plugins/manifest.ts";
import type { Check } from "../doctor/rows/check-row.types.ts";
import { messageOf, isFixNeeded } from "../doctor/doctor-repair.ts";
import { PromptCancelled } from "../prompts.ts";
import type { Prompts } from "../prompts.types.ts";
import type { OnboardOptions, Session } from "./run-inputs.ts";

/** A row whose repair onboard runs: it creates something, which is asked first, or it writes a setting onboard would write itself (`Repair.atOnboarding`). */
type Offer = Readonly<{ name: string; repair: RunnableRepair }>;

/**
 * Whether onboard runs a repair of this kind at all: one a person must make names its item and is not run.
 * @param repair the repair a row offers
 */
const isOffered = (repair: RunnableRepair): boolean => repair.creates !== undefined || repair.atOnboarding === true;

const offersOf = (checks: readonly Check[]): Offer[] => checks.filter(isFixNeeded).flatMap(({ name, repair }) =>
  (repair === undefined || repair.item !== undefined || !isOffered(repair) ? [] : [{ name, repair }]));

/** Whether to create what a repair names. */
type Consent = (creates: string) => Promise<boolean>;

/** Runs the repair of each offer among `checks` that creates nothing, or whose creation `consent` gives, saying through `deps` what each did (HEY-8). */
export async function offerRepairs(checks: readonly Check[], consent: Consent, deps: Session): Promise<void> {
  for (const offer of offersOf(checks)) {
    if (offer.repair.creates === undefined || (await consent(offer.repair.creates))) await runOffer(offer, deps);
  }
}

/**
 * Runs the repair of an offer, saying through `deps` what it did, or why it could not: onboard goes on either way.
 * @param offer the row's name and the repair it offers
 * @param offer.name the row's name, said when the repair fails
 * @param offer.repair the repair to run
 * @param deps the session's dependencies
 */
async function runOffer({ name, repair }: Offer, deps: Session): Promise<void> {
  const result = await repair.run().catch((err: unknown) => ({ ok: false, line: messageOf(err) }));
  if (result.ok) deps.say.done(result.line);
  else deps.say.warning(`Could not repair ${name}`, result.line);
}

/** Yes on a profile run, which `options` name, since the profile is the consent, as `doctor --fix` is; asked through `deps` of a person at a terminal; no otherwise. */
export function consentOf(options: OnboardOptions, deps: Session): Consent {
  if (options.profile !== undefined) return async () => true;
  return deps.interactive ? askingConsent(deps.prompts) : async () => false;
}

/** Asks each creation through `prompts`, yes by default. A person who stops a question (Ctrl-C, Esc) is asked nothing more. */
function askingConsent(prompts: Prompts): Consent {
  let stopped = false;
  return async (creates) => {
    if (stopped) return false;
    const answer = await confirmedOrStopped(prompts, `Create ${creates}?`);
    stopped = answer === null;
    return answer === true;
  };
}

/** The answer to `message` asked through `prompts`, yes by default, or null when the person stopped the question. */
async function confirmedOrStopped(prompts: Prompts, message: string): Promise<boolean | null> {
  try {
    return await prompts.confirm({ message, initial: true });
  } catch (err) {
    if (err instanceof PromptCancelled) return null;
    throw err;
  }
}
