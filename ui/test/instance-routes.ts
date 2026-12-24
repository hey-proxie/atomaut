import { join } from "node:path";
import type { BrowserContext, Page, Response, Route } from "playwright-core";
import { locate } from "../../src/ticket-mode/ui-server/ui-build.ts";
import { answerFor, type Request, type Stand } from "./fixtures.ts";
import { UI_ROOT } from "./site.ts";

const DIST = join(UI_ROOT, "dist");
const RUNS = "/runs/";

/**
 * The policy `ticket:ui` sends with every page (`PAGE_CSP` in `ui-server.ts`).
 * A page that needs more than it allows, such as a linked stylesheet, fails its check here.
 */
export const PAGE_CSP = "default-src 'self'; style-src 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:";

/** What the stand-in does with an instance call: answers it, or `hold`s it, which leaves every read loading. */
export type Serving = Readonly<{ stand?: Stand; hold?: boolean }>;

const isInstanceCall = (pathname: string): boolean => pathname === "/api/connections" || /^\/(c\/[^/]+\/)?api\//.test(pathname);

/** The paths of the calls a stand-in was asked, in order, and each with its method and body in `requests`. */
export type Asked = string[] & { requests: Request[] };

const ANSWER_MS = 10_000;

/**
 * Runs `act` (a click, say) and resolves with the answer to the call it makes to the path ending `suffix`.
 * It waits for the answer, not the request: `page.waitForRequest` resolves before `serveInstance` records the call, which it does before it answers.
 * @param page the page that makes the call
 * @param suffix the end of the call's path, such as `/api/search`
 * @param act the action that makes the call, such as a click
 */
export async function answeredAfter(page: Page, suffix: string, act: () => Promise<void>): Promise<Response> {
  const [response] = await Promise.all([page.waitForResponse((answer) => new URL(answer.url()).pathname.endsWith(suffix), { timeout: ANSWER_MS }), act()]);
  return response;
}

/**
 * Answers the instance calls of every page of `context`, and the client-side routes of the built site. Returns the paths of the calls it was asked, in order.
 * The build is static and `astro preview` knows no instance, so a page check answers the calls itself, as the component checks do with `fixtures.ts`.
 * @param context the browser context whose pages make the calls
 * @param serving the instance stand-in that answers them
 * @param serving.stand the instance's answers, as `fixtures.ts` gives them
 * @param serving.hold whether every instance call is left unanswered
 */
export async function serveInstance(context: BrowserContext, { stand = {}, hold = false }: Serving = {}): Promise<Asked> {
  const asked = Object.assign([] as string[], { requests: [] as Request[] });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (isInstanceCall(url.pathname)) return answerInstanceCall(route, url, { asked, stand, hold });
    if (route.request().resourceType() === "document") return sendPage(route, url.pathname);
    return route.continue();
  });
  return asked;
}

async function answerInstanceCall(route: Route, url: URL, { asked, stand, hold }: Required<Serving> & { asked: Asked }): Promise<void> {
  const path = `${url.pathname}${url.search}`;
  asked.push(path);
  const request = { method: route.request().method(), body: route.request().postData() === null ? undefined : route.request().postDataJSON() };
  asked.requests.push({ ...request, path });
  const held = hold || (stand.holdInstance === true && url.pathname !== "/api/connections");
  if (held) return;
  const answer = answerFor(stand, path, request);
  return route.fulfill({ status: answer?.status ?? 404, contentType: "application/json", body: answer?.body ?? JSON.stringify({ error: `no route ${path}` }) });
}

/**
 * Answers a page of the build: `/runs/<key>` with the runs page, as `ticket:ui` does, and any other document as the preview serves it, with the page's policy.
 * `/runs/<key>` has no file of its own, so the nearest page above answers it, from the same `locate` as `ticket:ui`.
 * @param route the document request to answer
 * @param pathname the path of the document, such as `/runs/A11-1`
 */
async function sendPage(route: Route, pathname: string): Promise<void> {
  const page = pathname.startsWith(RUNS) ? locate(DIST, pathname) : null;
  if (page !== null) return route.fulfill({ path: page.file, contentType: "text/html; charset=utf-8", headers: { "content-security-policy": PAGE_CSP } });
  const response = await route.fetch();
  return route.fulfill({ response, headers: { ...response.headers(), "content-security-policy": PAGE_CSP } });
}
