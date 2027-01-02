// @ts-check
/**
 * What the board checks itself of a verdict that would close a note (HEY-675): the pull request it names is merged, or the line it names is in the code. A code host or a clone that cannot be asked is never a yes.
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import type { ProofAsk, ProofFound } from "./proof.types.ts";
import type { Checked, Judgement, LineProof } from "./triage.types.ts";

/** How a refusal opens when the code host gave no answer, which a run lists among its failures: it refuses every proof by pull request, and reads as a judge that proved little. */
export const UNASKED = "the code host could not be asked about";
/** How a refusal starts when the proof's check failed rather than the proof. */
export const UNCHECKED = "the proof could not be checked";

/** The least a proof's line must say, so that a brace or a blank line proves nothing. */
const LEAST_LINE = 12;

const PULL = /^([\w.-]+\/[\w.-]+)#(\d+)$/;

/** Whether a judgement's `verdict` would close its note. */
export const isClosingVerdict = ({ verdict }: Pick<Judgement, "verdict">): boolean => verdict === "fixed" || verdict === "out-of-date";

/** The `judgement` turned to `unsure`, with `why`. */
export const refused = (judgement: Judgement, why: string): Checked => ({ ...judgement, verdict: "unsure", claimed: judgement.verdict, refused: why });

const repositoryNamed = ({ repositories }: ProofAsk, slug: string) => repositories.find((each) => each.slug.toLowerCase() === slug.toLowerCase());

/**
 * `judgement` as the board accepts it: unchanged, or `unsure` with why. Only `fixed` and `out-of-date` are checked here.
 * @param ask the board's repositories and how to read them
 * @param judgement the judge's verdict on one note
 */
export async function checkProof(ask: ProofAsk, judgement: Judgement): Promise<Checked> {
  if (!isClosingVerdict(judgement)) return judgement;
  const { proof, verdict, replacedBy } = judgement;
  if (proof === undefined) return refused(judgement, "it gives no proof");
  if (verdict === "out-of-date" && replacedBy === undefined) return refused(judgement, "it does not say what replaced the thing");
  const found = await attemptAsync(() => ("pull" in proof ? checkPull(ask, proof.pull) : checkLine(ask, proof)));
  if (!found.ok) return refused(judgement, `${UNCHECKED}: ${messageOf(found.error)}`);
  if (found.value.why !== undefined) return refused(judgement, found.value.why);
  return found.value.mergedAt === undefined ? judgement : { ...judgement, mergedAt: found.value.mergedAt };
}

/** Whether line `line` of `path` in the repository `slug` holds the `text` the proof says, spaces at the ends aside, as `ask` reads it. */
async function checkLine(ask: ProofAsk, { repository: slug, path, line, text }: LineProof): Promise<ProofFound> {
  const repository = repositoryNamed(ask, slug);
  if (repository === undefined) return { why: `${slug} is no repository of the board` };
  if (text.trim().length < LEAST_LINE) return { why: "the line it names is too short to prove anything" };
  const content = await ask.seams.fileAt(repository, path);
  if (content === null) return { why: `${slug} has no file ${path}` };
  if (content.split("\n")[line - 1]?.trim() !== text.trim()) return { why: `${path}:${line} does not read as the proof says` };
  return {};
}

/** Whether the pull request `pull` is one of the board's repositories' and merged, by the time the code was read at, as `ask` reads it. */
async function checkPull(ask: ProofAsk, pull: string): Promise<ProofFound> {
  const [, slug, number] = PULL.exec(pull) ?? [];
  const repository = slug === undefined ? undefined : repositoryNamed(ask, slug);
  if (repository === undefined) return { why: `${pull} is no pull request of the board's repositories` };
  const merge = await ask.seams.readPullMerge(`https://github.com/${repository.slug}/pull/${number}`);
  if (merge?.state !== "merged") return { why: merge === null ? `${UNASKED} ${pull}` : `${pull} is not merged` };
  if (ask.mergedBefore !== undefined && !(Date.parse(merge.mergedAt ?? "") <= Date.parse(ask.mergedBefore))) return { why: `${pull} was not merged when the code was read` };
  return { mergedAt: merge.mergedAt ?? undefined };
}

/**
 * Each `duplicate` checked against the verdicts of the run: it must lead, through other duplicates if need be, to a note that is not being closed, or name an open ticket.
 * @param verdicts every checked verdict of the run
 * @param closing the ids the run would close
 * @param openKeys the keys of the open tickets
 */
export function checkDuplicates(verdicts: readonly Checked[], closing: ReadonlySet<string>, openKeys: ReadonlySet<string>): Checked[] {
  const byId = new Map(verdicts.map((each) => [each.id, each]));
  return verdicts.map((each) => {
    if (each.verdict !== "duplicate") return each;
    const root = rootOf(byId, each);
    const isHeld = root !== undefined && !closing.has(root.id);
    if (isHeld || openKeys.has(each.duplicateOf ?? "")) return each;
    return refused(each, `${each.duplicateOf ?? "nothing"} is no note that stays held and no open ticket`);
  });
}

/**
 * The note a duplicate leads to that is not itself a duplicate, or undefined for an unknown id or a circle.
 * @param byId the verdicts by note id
 * @param from the duplicate
 */
export function rootOf(byId: ReadonlyMap<string, Checked>, from: Checked): Checked | undefined {
  const passed = new Set<string>();
  let at: Checked | undefined = from;
  while (at?.verdict === "duplicate" && !passed.has(at.id)) {
    passed.add(at.id);
    at = byId.get(at.duplicateOf ?? "");
  }
  return at?.verdict === "duplicate" ? undefined : at;
}
