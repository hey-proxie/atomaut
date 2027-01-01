/** The audit as text: the count of each class, then each rule under its class. */
import type { Audit, RuleClass, Verdict } from "./audit.types.ts";
import { REGISTER_FILE } from "./register.ts";

const CLASSES: readonly RuleClass[] = ["enforced", "partially enforced", "judgment-based", "unenforced", "uncertain"];

/**
 * The report's text.
 * @param audit what was found
 * @param audit.root the repository's root
 * @param audit.requiredCheck the check the register names, or null
 * @param audit.hasRegister whether the repository has a register
 * @param audit.verdicts each rule with its class
 */
export function auditText({ root, requiredCheck, hasRegister, verdicts }: Audit): string {
  const of = (ruleClass: RuleClass): Verdict[] => verdicts.filter((verdict) => verdict.class === ruleClass);
  const lines = [`Instruction audit of ${root}`];
  if (!hasRegister) lines.push(`No ${REGISTER_FILE}, so every rule reads uncertain. To start one, see docs/guide/instruction-audit.md of atomaut.`);
  if (requiredCheck !== null) lines.push(`Required check, as the register names it: ${requiredCheck.job} in ${requiredCheck.workflow}. The audit does not read branch protection.`);
  lines.push(CLASSES.map((ruleClass) => `${ruleClass} ${of(ruleClass).length}`).join(", "));
  const sections = CLASSES.flatMap((ruleClass) => (of(ruleClass).length === 0 ? [] : ["", ruleClass, ...of(ruleClass).map(verdictText)]));
  return [...lines, ...sections].join("\n");
}

function verdictText({ rule, id, cites, runs, note }: Verdict): string {
  const at = rule.line === 0 ? rule.source : `${rule.source}:${rule.line}`;
  const lines = [`  ${at}${id === undefined ? "" : ` [${id}]`}  ${rule.text}`];
  if (cites !== undefined) lines.push(`    held by ${cites}; runs: ${runs}`);
  if (note !== undefined) lines.push(`    ${note}`);
  return lines.join("\n");
}
