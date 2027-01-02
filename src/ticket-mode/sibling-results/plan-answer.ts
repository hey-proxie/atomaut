/** The plan's answer to its siblings' leftovers (HEY-656): it names a place or a sibling shown, or says why none is related. Texts in, words out. PURE. */

export const SIBLINGS_HEADING = "## What the siblings left";

const NONE_RELATED = /^\s*(?:[*+-]\s+)?(?:\*\*)?None is related(?:\*\*)?:(?:\*\*)?[^\S\n]*\S/im;

const NOT_IN_A_WORD = String.raw`[\p{L}\p{N}-]`;

const isNamed = (section: string, name: string): boolean => new RegExp(`(?<!${NOT_IN_A_WORD})${RegExp.escape(name.toLowerCase())}(?!${NOT_IN_A_WORD})`, "u").test(section.replaceAll("`", "").toLowerCase());

/**
 * What the plan files, `plans`, miss of the siblings' leftovers the brief showed, `shown` (their places and keys), or null when nothing is missing.
 */
export function siblingsMiss(plans: readonly string[], shown: readonly string[]): string | null {
  if (shown.length === 0) return null;
  const sections = plans.flatMap((plan) => sectionIn(plan) ?? []);
  if (sections.length === 0) return `the plan has no "${SIBLINGS_HEADING}" section, though its brief listed what finished siblings left`;
  if (sections.some((section) => NONE_RELATED.test(section) || shown.some((name) => isNamed(section, name)))) return null;
  return `the plan's "${SIBLINGS_HEADING}" section names no place or sibling its brief listed, and has no line "None is related: <reason>"`;
}

/** Whether `line` is the section's heading, as it is or with the ticket's key a batch's brief puts after it. */
const isHeading = (line: string): boolean => line === SIBLINGS_HEADING || line.startsWith(`${SIBLINGS_HEADING}:`);

/** The section of `plan`, from its heading to the next heading of its level or above, or null when it has none. */
function sectionIn(plan: string): string | null {
  const lines = plan.split("\n");
  const from = lines.findIndex((line) => isHeading(line.trim()));
  if (from === -1) return null;
  const to = lines.findIndex((line, index) => index > from && /^#{1,2}\s/.test(line));
  return lines.slice(from + 1, to === -1 ? undefined : to).join("\n");
}
