/**
 * What a builder that did not finish was stopped by, as far as its one line of reason says. PURE.
 */
import { isLimitMessage } from "../../accounts/account-limit-message.ts";

/** The provider did not answer, or will not serve this account: another builder's work says nothing about this one's. */
const UNSERVED = /^API Error: (?:429|5\d\d|Overloaded|Connection)|^Request timed out|Credit balance is too low|Invalid API key|authentication_error|Please run \/login/i;
const MODEL_REFUSED = /issue with the selected model|model\b[^.]*\b(?:not found|does not exist|not available|not supported)|not_found_error[^.]*model/i;

/** Whether `reason` says the builder was lost to its provider, not that its work failed. */
export const isProviderLost = (reason: string): boolean => isLimitMessage(reason) || UNSERVED.test(reason);

/** Whether `reason` says the model the builder named is not one it may use. */
export const isModelRefused = (reason: string): boolean => MODEL_REFUSED.test(reason);
