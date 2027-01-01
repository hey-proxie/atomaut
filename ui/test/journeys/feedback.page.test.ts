/** J-FEEDBACK-01 on the page a person acts on: Respond to review on a run's page, over the built site in Chromium. */
import { serveInstance } from "../instance-routes.ts";
import { detailStand, queueOf, RUNS_OF } from "../run-detail/run-detail-stand.ts";
import { launchBrowser, startSite } from "../site.ts";
import type { SharedSite } from "../site.types.ts";

const shared = {} as SharedSite;
beforeAll(async () => {
  shared.site = await startSite();
  shared.browser = await launchBrowser();
});
afterAll(async () => {
  await shared.browser?.close();
  await shared.site?.stop();
});

it("Respond to review on a run's page posts one respond call for that run", async () => {
  const context = await shared.browser.newContext();
  const asked = await serveInstance(context, { stand: detailStand("ready", { post: () => queueOf([RUNS_OF.ready.runs[0]]) }) });
  const page = await context.newPage();
  await page.goto(`${shared.site.origin}/runs/A11-180`);
  await Promise.all([page.waitForResponse((answer) => answer.request().method() === "POST"), page.getByRole("button", { name: "Respond to review" }).click()]);
  expect(asked.requests.filter(({ method, path }) => method === "POST" && path.includes("/queue")).map(({ path }) => path)).toEqual(["/c/personal/api/queue/A11-180/respond"]);
  await context.close();
});
