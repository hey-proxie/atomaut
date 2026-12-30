// @ts-check
import type { ReviewStep } from "../../../src/plugins/contracts/reviewer.types.ts";
import { cut, PLAN_LIMIT } from "./quoted-text.ts";

/** What the reviewer is told about a step whose section of the plan the pool could not find. */
export const NO_SECTION_LINE = "The board found no section of the plan for this step, so go by the `Partial:` line of the pull request body for what the step is to do.";

/** {@link NO_SECTION_LINE} for one part of a step (HEY-323), whose `Partial:` line names the step before it. */
export const PART_NO_SECTION_LINE = "The board found no section of the plan for this step, so go by the pull request body for what this part is to do.";

/** What the reviewer holds a step's changes to, whatever the step: the ratchets only move one way (A11-175), unless the ticket's explicit decision says otherwise (A11-213). */
export const RATCHET_RULE = "Hold it to the ratchets' direction: a baseline or allow-list it changes only shrinks, a rule or check it changes only tightens, and a change the other way is a defect, "
  + "unless the ticket's explicit decision says otherwise.";

/**
 * Which step the reviewer judges, `step` of `of`: the whole of it, or (HEY-323) one `part` of it.
 * @param reviewed the step the reviewer judges
 * @param reviewed.step the step's number
 * @param reviewed.of the number of steps in the plan
 * @param reviewed.part whether the pull request is one part of the step
 */
const stepOpening = ({ step, of, part }: ReviewStep): string => (part === true
  ? `This pull request is one part of step ${step} of ${of} of its ticket's plan: more than one pull request delivers the step, and its \`Partial:\` line names the last step finished, not the step under review. `
    + `Judge it against step ${step}'s section and what its own body says it delivers. Do not block it for work of step ${step} that the body leaves to another part. Work the body claims and the diff lacks is still a finding.`
  : `This pull request is step ${step} of ${of} of its ticket's plan. Review it against that step and not against the whole ticket.`);

/**
 * The steps of the `of` already delivered (HEY-323), `merged`, each with its pull requests, and that their work is not owed. Nothing when there are none.
 * @param reviewed the step and the steps already merged
 * @param reviewed.of the number of steps in the plan
 * @param reviewed.merged the steps already delivered, each with its pull requests
 */
const mergedStepWords = ({ of, merged }: ReviewStep): string[] => (merged === undefined ? [] : [
  `${merged.map(({ step, prs }) => `- step ${step} of ${of}: ${prs.join(", ") || "no pull request recorded"}`).join("\n")}\n\n`
    + "These steps have merged; their work is not owed by this pull request, and its absence from this diff is not a finding.",
]);

/**
 * The step a partial pull request is judged against (A11-175), as `reviewed` holds it: which step it is, its section of the plan or the line that says there is none, the ratchets' direction and the steps already merged.
 * @param reviewed the step the pull request is judged against
 */
export const stepWords = (reviewed: ReviewStep): string => {
  const { step, section, part } = reviewed;
  const noSection = part === true ? PART_NO_SECTION_LINE : NO_SECTION_LINE;
  return [
    stepOpening(reviewed),
    section === null ? noSection : `The plan's section for step ${step}:\n\n${cut(section, PLAN_LIMIT)}`,
    RATCHET_RULE,
    ...mergedStepWords(reviewed),
  ].join("\n\n");
};
