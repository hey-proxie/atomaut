// @ts-check
/**
 * A person's answer proposed as a project decision. A proposal is not policy: it becomes one when an owner accepts it ({@link ./accept.ts}) and commits the file.
 */
import { decisionsIn, readDecisions, verdictOf } from "./decisions.ts";
import { GUIDANCE_FOLDER } from "./git-source.ts";
import type { Decision, GuidanceSource } from "./guidance.types.ts";
import { keepProposal, proposalsIn } from "./proposal-store.ts";
import type { Answering, Proposal, Replacing, Standing } from "./proposals.types.ts";
import { isSameQuestion } from "./question-match.ts";
import { isSensitive } from "./sensitive.ts";

/** The items of the escalation list whose answers are never kept. */
const NEVER_KEPT: ReadonlySet<string> = new Set(["access", "legal"]);

/**
 * Proposes the `answering` person's answer for one repository, when it keeps decisions. A proposal that matches an open one, or an accepted decision, adds its source to that one.
 * @param source the repository's guidance
 * @param answering the question, the answer, where they were given and where proposals are kept
 * @returns the proposal kept, or null when none is
 */
export async function proposeDecision(source: GuidanceSource, answering: Answering): Promise<Proposal | null> {
  if (!hasDecisionsFolder(source) || !await isKeepable(answering)) return null;
  const { stateDir, repo, now } = answering;
  const open = await proposalsIn(stateDir, now);
  const same = open.find((each) => each.repo === repo && isSameQuestion(each.question, answering.question));
  const proposal = same !== undefined && plain(same.answer) === plain(answering.answer) ? withSource(same, answering.url) : await newProposal(source, answering, { open, replacing: same?.id });
  await keepProposal(stateDir, proposal);
  return proposal;
}

const hasDecisionsFolder = ({ files }: GuidanceSource): boolean => files.some(({ path }) => path.startsWith(`${GUIDANCE_FOLDER}/decisions/`));

const isKeepable = async ({ question, answer, escalation }: Answering): Promise<boolean> =>
  question !== "" && !isNeverKept(escalation) && !await isSensitive(`${question}\n${answer}`);

const isNeverKept = (escalation = ""): boolean => NEVER_KEPT.has(escalation);

const plain = (text: string): string => text.replaceAll(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();

/** The `open` proposal, which gives the same answer, with the source at `url` too. PURE. */
const withSource = (open: Proposal, url: string): Proposal => ({ ...open, sources: [...new Set([...open.sources, url])] });

async function newProposal(source: GuidanceSource, answering: Answering, { open, replacing }: Replacing): Promise<Proposal> {
  const { repo, ticket, question, answer, escalation, url, today, now } = answering;
  const { adds, supersedes, taken } = await standingFor(source, answering);
  const id = replacing ?? freeId(`D-${ticket}`, new Set([...taken, ...open.map((each) => each.id)]));
  return { id, repo, ticket, question, answer, ...(escalation !== undefined && { escalation }), sources: [url], date: today, at: now, supersedes, ...(adds !== undefined && { adds }) };
}

/**
 * How the answer stands to the decisions there are: the one in force it only repeats, or those it replaces, and the ids in use. Read from `source`: how the `answer` to `question` stands `today`.
 */
async function standingFor(source: GuidanceSource, { question, answer, today }: Answering): Promise<Standing> {
  const { read } = await readDecisions(source);
  const { usable } = await decisionsIn(source, { today, labels: null });
  const isAsking = (decision: Decision): boolean => isSameQuestion(decision.question, question);
  const repeated = usable.find((decision) => isAsking(decision) && plain(verdictOf(decision)) === plain(answer));
  const replaced = repeated === undefined ? read.filter((decision) => isAsking(decision) && decision.status === "accepted") : [];
  return { ...(repeated !== undefined && { adds: repeated.id }), supersedes: replaced.map(({ id }) => id), taken: read.map(({ id }) => id) };
}

/**
 * `wanted`, or the first of `wanted-2`, `wanted-3`... that is not taken. PURE. `taken` are the ids in use.
 */
function freeId(wanted: string, taken: ReadonlySet<string>): string {
  let id = wanted;
  for (let at = 2; taken.has(id); at += 1) id = `${wanted}-${at}`;
  return id;
}
