// @ts-check
/** Which rule of `tickets.filing.gather` a finding matches (HEY-609): the finding is gathered for that rule, and the board files no ticket for it by itself. PURE. */
import type { GatherRule } from "../../settings/index.types.ts";
import type { Gatherable, RepositoryName } from "./gathered.types.ts";

/**
 * The first rule whose repository is one of the finding's and whose title or description pattern matches, in any case, or undefined.
 * @param rules the host's rules
 * @param finding what the finding says and the repositories it is about
 * @param nameOf the current `owner/name` of a repository or clone key, lower-cased
 */
export function gatherRuleFor(rules: readonly GatherRule[], finding: Gatherable, nameOf: RepositoryName): GatherRule | undefined {
  const about = new Set(finding.repositories.map(nameOf).filter((name) => name !== undefined));
  return rules.find((rule) => {
    const repository = nameOf(rule.repository);
    return repository !== undefined && about.has(repository) && (doesMatch(rule.title, finding.title) || doesMatch(rule.description, finding.description));
  });
}

/**
 * Whether `text` matches `pattern`; a rule without the pattern matches nothing by it.
 * @param pattern a regular expression as text
 * @param text what it is matched against
 */
const doesMatch = (pattern: string | undefined, text: string): boolean => pattern !== undefined && new RegExp(pattern, "i").test(text);
