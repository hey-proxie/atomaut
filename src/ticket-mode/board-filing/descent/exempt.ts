// @ts-check
/** Which findings keep today's way whatever their descent (HEY-324): those held for an escalation item and then released, and those that speak of security or data loss. A missed one is still filed, and still shown in its chain's line. PURE. */
import type { Text } from "./subject.ts";

/** The words of security and data loss. They err towards today's way. */
const SECURITY_OR_DATA_LOSS = new RegExp(String.raw`\b(?:${[
  "security|vulnerabilit(?:y|ies)|exploit(?:s|ed|able)?|injection|credentials?|secrets?|passwords?|api[ -]keys?|leak(?:s|ed|ing)?|unauthori[sz]ed|privileges?",
  String.raw`(?:read|print|log|show|expose)s? (?:the |a )?token`,
  String.raw`data loss|lost data|data (?:is|gets|was|are) lost|los(?:es?|t) (?:the |a |their |its )?(?:[\w']+ )?(?:data|work|changes|file)|corrupt(?:s|ed|ion)?`,
  String.raw`(?:delete|overwrite|destroy|discard|erase|wipe)s?\b[^.\n]{0,60}?\b(?:data|files?|work|changes|commits?|branch(?:es)?)`,
].join("|")})\b`, "i");

/**
 * Whether `finding` keeps today's way. A finding that names an escalation item reaches the filing only once a person has released it.
 * @param finding the finding's words, and the escalation item it names
 */
export const isExempt = (finding: Text & Readonly<{ escalation: string | null }>): boolean => finding.escalation !== null || SECURITY_OR_DATA_LOSS.test(`${finding.title}\n${finding.description}`);
