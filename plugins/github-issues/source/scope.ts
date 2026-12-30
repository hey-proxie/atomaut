import type { Ticket } from "../../../src/plugins/contracts/tracker-records.types.ts";
import { callGitHub, fetchAllPages } from "../client.ts";
import type { IssueJson, Repository } from "../index.types.ts";
import { attachmentIn, CLAIM_PREFIX, fetchComments, fetchEachIssue, fetchIssue, fetchOpenChildren, repositoryPath, ticketOf } from "../issues.ts";
import { numberOf } from "../mapping.ts";
import { fetchIssueOrThrow } from "../moves.ts";
import type { IssuesSourceOptions } from "../source.types.ts";
import type { Call, IssueReader, LoginReader, LookupInputs, Milestone, NumberFor, TicketReadInputs, UserAnswer } from "./scope.types.ts";

/**
 * The shared reads and writes of one repository's source. The viewer's login is asked once and kept.
 * @param options the repository, its client and the pick scope
 */
export function scopeOf(options: IssuesSourceOptions) {
  const at: Repository = { client: options.client, owner: options.owner, repo: options.repo, prefix: options.prefix };
  const base = repositoryPath(at);
  const numberFor = (key: string): number | null => numberOf(at.prefix, key);
  const call: Call = <T>(method: string, path: string, body?: unknown): Promise<T> => callGitHub<T>(at.client, method, { path, body });
  return {
    at, base, options, numberFor, call,
    ...lookupsOf({ at, base, numberFor, call }),
    ...ticketReadsOf({ at, numberFor }),
  };
}

function lookupsOf({ at, base, numberFor, call }: LookupInputs) {
  return {
    issueOf: (key: string): Promise<IssueJson> => fetchIssueOrThrow(at, numberFor(key), key),
    fetchLogin: loginOf(call),
    fetchMilestones: (): Promise<Milestone[]> => fetchAllPages<Milestone>(at.client, `${base}/milestones?state=open`),
    postComment: (number: number, body: string): Promise<unknown> => call("POST", `${base}/issues/${number}/comments`, { body }),
    fetchBlockedBy: (number: number): Promise<IssueJson[]> => fetchAllPages<IssueJson>(at.client, `${base}/issues/${number}/dependencies/blocked_by`),
  };
}

function loginOf(call: Call): LoginReader {
  let login: string | null = null;
  return async () => {
    if (login === null) {
      const user = await call<UserAnswer>("GET", "/user");
      login = user.login;
    }
    return login;
  };
}

function ticketReadsOf({ at, numberFor }: TicketReadInputs) {
  return {
    fetchClaimant: (number: number): Promise<string | null> => claimantOf(at, number),
    fetchByKey: fetchByKeyOf(at, numberFor),
    fetchTicket: (key: string): Promise<Ticket | null> => fetchTicketByKey(at, numberFor, key),
  };
}

async function claimantOf(at: Repository, number: number): Promise<string | null> {
  const comments = await fetchComments(at, number);
  const latest = comments.map(({ body }) => body ?? "").findLast((body) => body.startsWith(CLAIM_PREFIX));
  return latest === undefined ? null : latest.slice(CLAIM_PREFIX.length).trim();
}

function fetchByKeyOf(at: Repository, numberFor: NumberFor) {
  return async <T>(keys: readonly string[], value: IssueReader<T>): Promise<Map<string, T>> => {
    const issues = await fetchEachIssue(at, keys, numberFor);
    return new Map(await Promise.all([...issues].map(async ([key, issue]) => [key, await value(issue)] as const)));
  };
}

async function fetchTicketByKey(at: Repository, numberFor: NumberFor, key: string): Promise<Ticket | null> {
  const number = numberFor(key);
  const issue = number === null ? null : await fetchIssue(at, number);
  if (issue === null) return null;
  const comments = await fetchComments(at, issue.number);
  const uploads = comments.flatMap((comment) => attachmentIn(comment)?.name ?? []);
  return ticketOf(at, issue, { children: await fetchOpenChildren(at, issue), uploads });
}
