// @ts-check
/** Which findings keep today's way whatever their descent (HEY-324): those held for an escalation item and then released, and those that speak of security or data loss. A missed one is still filed, and still shown in its chain's line. PURE. */
import type { Text } from "./subject.ts";

/** The words of security and data loss. They err towards today's way. */
const SECURITY_OR_DATA_LOSS = /\b(?:security|vulnerabilit(?:y|ies)|exploit(?:s|ed|able)?|injection|credentials?|secrets?|passwords?|token leak|leaked|unauthori[sz]ed|privileges?|data loss|lost data|loses data|(?:deletes|overwrites) data|corrupt(?:s|ed|ion)?)\b/i;

/**
 * Whether `finding` keeps today's way. A finding that names an escalation item reaches the filing only once a person has released it.
 * @param finding the finding's words, and the escalation item it names
 */
export const isExempt = (finding: Text & Readonly<{ escalation: string | null }>): boolean => finding.escalation !== null || SECURITY_OR_DATA_LOSS.test(`${finding.title}\n${finding.description}`);
