import { AppTokenFailureError } from "./failure.ts";
import type { Fetch, GithubRequest, Reply } from "./github-api.types.ts";
import { isRateLimited, rateLimitedWords, retryTime } from "./rate-limit.ts";

export const GITHUB_API = "https://api.github.com";

export const REQUEST_TIMEOUT_MS = 15_000;
export const HTTP_OK = 200;
export const HTTP_CREATED = 201;
export const HTTP_NOT_FOUND = 404;

export async function callGithub(fetch: Fetch, request: GithubRequest) {
  const { url, method, expect, stage } = request;
  const reply = await sendRequest(fetch, request);
  const body = await reply.text();
  if (reply.status === request.absent) return null;
  if (reply.status !== expect) {
    const when = isRateLimited(reply, body) ? `${rateLimitedWords(retryTime(reply))}: ` : "";
    throw new AppTokenFailureError(stage, `${when}${method} ${new URL(url).pathname} answered ${reply.status}: ${body.slice(0, 200)}`);
  }
  return parseJson(body, request);
}

/** The reply `fetch` gets for the `url` and `method` of a request signed with `jwt`, or a failure at its `stage` when nothing answers. */
async function sendRequest(fetch: Fetch, { url, method, jwt, stage }: GithubRequest): Promise<Reply> {
  try {
    return await fetch(url, { method, headers: { authorization: `Bearer ${jwt}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" } });
  } catch (error) {
    throw new AppTokenFailureError(stage, `${method} ${new URL(url).pathname} did not answer`, { cause: error });
  }
}

/** `body` parsed as JSON, or a failure at the `stage` of the request to `url` by `method` when it is not JSON. */
function parseJson(body: string, { url, method, stage }: GithubRequest): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch (error) {
    throw new AppTokenFailureError(stage, `${method} ${new URL(url).pathname} answered something that is not JSON`, { cause: error });
  }
}
