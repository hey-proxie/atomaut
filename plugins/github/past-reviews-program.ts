#!/usr/bin/env node
/**
 * The code host's reads for the set the auto-answer replay runs on (HEY-52), printed as JSON. Every read is read-only.
 * `pulls <organisation>...` prints each pull request of the organisations' repositories with its reviews; `body <url>` prints a pull request's description and each edit of it.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import type { BodyRead, PastPull } from "../../src/ticket-mode/auto-answers/past-cases.types.ts";
import type { BodyResource, PageAsked, PullPage } from "./past-reviews.types.ts";

const PULLS = `query($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){pullRequests(first:50,after:$after){pageInfo{hasNextPage endCursor} nodes{url headRefName title reviews(first:100){nodes{body submittedAt author{login}}}}}}}`;

const BODY = `query($url:URI!){resource(url:$url){... on PullRequest{body userContentEdits(first:100){nodes{editedAt diff}}}}}`;

const execFileAsync = promisify(execFile);

const gh = async (...arguments_: string[]): Promise<string> => {
  const { stdout } = await execFileAsync("gh", arguments_, { maxBuffer: 256 * 1024 * 1024 });
  return stdout;
};

const pullsOfOrganisation = async (organisation: string): Promise<PastPull[]> => {
  const listed = await gh("repo", "list", organisation, "--limit", "200", "--json", "name", "--jq", ".[].name");
  const pulls: PastPull[] = [];
  const names = listed.split("\n").filter((each) => each !== "");
  for (const name of names) pulls.push(...(await pullsOfRepository(organisation, name)));
  return pulls;
};

async function pullsOfRepository(owner: string, name: string): Promise<PastPull[]> {
  const pulls: PastPull[] = [];
  let after: string | null = null;
  do after = await pageInto(pulls, { owner, name, after });
  while (after !== null);
  return pulls;
}

/**
 * Adds one page of the repository's pull requests to `pulls` and gives the cursor of the next, or null after the last.
 * @param pulls the pull requests read so far
 * @param page the page to read
 * @param page.owner the repository's owner
 * @param page.name the repository's name
 * @param page.after the cursor the page follows, or null for the first
 */
async function pageInto(pulls: PastPull[], { owner, name, after }: PageAsked): Promise<string | null> {
  const cursor = after === null ? [] : ["-f", `after=${after}`];
  const page: PullPage = JSON.parse(await gh("api", "graphql", "-f", `query=${PULLS}`, "-f", `owner=${owner}`, "-f", `name=${name}`, ...cursor));
  const { pageInfo, nodes } = page.data.repository.pullRequests;
  pulls.push(...nodes);
  return pageInfo.hasNextPage ? pageInfo.endCursor : null;
}

const bodyOf = async (url: string): Promise<BodyRead> => {
  const { data: { resource } }: BodyResource = JSON.parse(await gh("api", "graphql", "-f", `query=${BODY}`, "-f", `url=${url}`));
  const edits = resource.userContentEdits.nodes.filter(({ diff }) => diff !== null).map(({ editedAt, diff }) => ({ at: Date.parse(editedAt), body: String(diff) }));
  return { body: resource.body, edits };
};

const read = async ([command, ...names]: readonly string[]): Promise<unknown> => {
  if (command === "body") return bodyOf(names[0]);
  const pulls: PastPull[] = [];
  for (const organisation of names) pulls.push(...(await pullsOfOrganisation(organisation)));
  return pulls;
};

const printed = await read(process.argv.slice(2));
process.stdout.write(JSON.stringify(printed));
