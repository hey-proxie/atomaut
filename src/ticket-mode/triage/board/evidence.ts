// @ts-check
/**
 * The one piece of evidence a second try at an unsure note is given (HEY-675): the pull request, ticket or file the judge said would settle it, fetched from the board's own repositories and tracker only.
 */
import { isTicketKey } from "../../board-filing/held/marks.ts";
import type { Repository } from "../triage.types.ts";
import type { EvidenceAsk } from "./evidence.types.ts";

/** The most characters of evidence a note carries. */
export const EVIDENCE_CHARS = 8000;

const PULL = /\b([\w.-]+\/[\w.-]+)#(\d+)\b/;
const TICKET = /\b[A-Z][A-Z0-9]*-\d+\b/;
const WORD = /[\w./-]+\.[A-Za-z]{1,8}\b/g;

/**
 * What `settledBy` names, as text, or null when it names nothing the board can fetch. THROWS when the code host, the tracker or a clone cannot be asked.
 * @param ask the board's repositories and how to read them
 * @param settledBy the judge's words
 */
export async function evidenceFor(ask: EvidenceAsk, settledBy: string): Promise<string | null> {
  const pull = PULL.exec(settledBy);
  const repository = ask.repositories.find(({ slug }) => slug.toLowerCase() === pull?.[1]?.toLowerCase());
  if (repository !== undefined) return pullEvidence(ask, repository, Number(pull?.[2]));
  const key = TICKET.exec(settledBy)?.[0];
  const ticket = key !== undefined && isTicketKey(key) ? await ticketEvidence(ask, key) : null;
  return ticket ?? fileEvidence(ask, settledBy);
}

const cut = (text: string): string => text.slice(0, EVIDENCE_CHARS);

async function pullEvidence({ readPullMerge, pullCommit }: EvidenceAsk, repository: Repository, number: number): Promise<string> {
  const merge = await readPullMerge(`https://github.com/${repository.slug}/pull/${number}`);
  if (merge === null) throw new Error(`the code host could not be asked about ${repository.slug}#${number}`);
  const commit = merge.state === "merged" ? await pullCommit(repository, number) : "";
  return cut(`${repository.slug}#${number} is ${merge.state}${merge.mergedAt === null ? "" : ` since ${merge.mergedAt}`}.\n${commit}`);
}

async function ticketEvidence({ readTicket }: EvidenceAsk, key: string): Promise<string | null> {
  const ticket = await readTicket(key);
  return ticket === null ? null : cut(`Ticket ${key}: ${ticket.title}\n\n${ticket.description}`);
}

/** The first file `settledBy` names that one of the repositories of `ask` has, with or without the repository's name before it. */
async function fileEvidence(ask: EvidenceAsk, settledBy: string): Promise<string | null> {
  const paths = settledBy.matchAll(WORD).map(([path]) => path).toArray();
  for (const path of paths) {
    const found = await fileIn(ask, path);
    if (found !== null) return found;
  }
  return null;
}

async function fileIn({ repositories, fileAt }: EvidenceAsk, path: string): Promise<string | null> {
  for (const repository of repositories) {
    const content = await fileAt(repository, withoutName(repository, path));
    if (content !== null) return cut(`${repository.slug} ${path}:\n${content}`);
  }
  return null;
}

/** `path` without the repository's name, or its `slug`, before it. */
function withoutName({ slug }: Repository, path: string): string {
  const own = [slug, slug.slice(slug.indexOf("/") + 1)].find((name) => path.startsWith(`${name}/`));
  return own === undefined ? path : path.slice(own.length + 1);
}
