// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `fetch` and `security` are injected; nothing reaches Linear or the Keychain
/**
 * The Linear source's plan attachments: attachPlan uploads a plan and moves its ticket, and detachPlan removes the plan's uploads again.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../../src/lib/temporary-fixture.ts";
import { LINEAR_API, linearSource } from "../linear.ts";
import { linear, planning, signed, done, notDone } from "./linear-fixture.ts";
import type { ErrorWithStatus } from "./attach-plan.types.ts";

/**
 * One upload Linear lists for a ticket: its id, its address and its title.
 * @param id the upload's id, which is also in its address
 * @param title the upload's title
 */
const upload = (id: string, title: string) => ({ id, url: `https://uploads.linear.app/org/${id}`, title });
/**
 * Resolves to the error a promise rejects with, or to what it resolves to when it does not reject.
 * @param promise the promise to settle
 */
const errorOrValue = async (promise: Promise<unknown>): Promise<unknown> => {
  try {
    return await promise;
  } catch (error) {
    return error;
  }
};

test("detachPlan() deletes the uploads titled as asked, leaves every other attachment, and repeats without error", async () => {
  const links = { url: "https://github.com/a11ign/x/pull/3", title: "a pull request" };
  const listing = () => ({ data: { issues: { nodes: [{ attachments: { nodes: [upload("a1", "NBF-1-0001-plan-fit.md"), upload("a2", "notes.md"), { id: "a3", ...links }, upload("a4", "NBF-1-adr-0001-zoom.md")] } }] } } });
  const { fetch, requests } = linear([listing(), { data: { attachmentDelete: { success: true } } }, { data: { attachmentDelete: { success: true } } }, { data: { issues: { nodes: [{ attachments: { nodes: [upload("a2", "notes.md"), { id: "a3", ...links }] } }] } } }]);
  const source = linearSource({ key: "k", fetch });
  await source.detachPlan!("NBF-1", ["NBF-1-0001-plan-fit.md", "NBF-1-adr-0001-zoom.md", "NBF-1-not-there.md"]);
  const deleted = requests.slice(1).map(({ init }) => JSON.parse(String(init.body)));
  assert.deepEqual(deleted.map(({ variables }) => variables.id), ["a1", "a4"], "only the plan's two uploads are deleted: not notes.md, and not the pull request link");
  assert.match(deleted[0].query, /attachmentDelete/);
  await source.detachPlan!("NBF-1", ["NBF-1-0001-plan-fit.md"]);
  assert.equal(requests.length, 4, "a repeat finds nothing under the title, so it deletes nothing");
});

const planFiles = () => {
  const directory = temporaryDirectory("linear-plan-");
  const plan = join(directory, "NBF-1-0001-plan-fit-to-view.md");
  const adr = join(directory, "NBF-1-adr-0001-zoom-anchor.md");
  writeFileSync(plan, "# Fit to view\n");
  writeFileSync(adr, "# Zoom anchor\n");
  return [plan, adr];
};

test("attachPlan() uploads each file to the address Linear signs, without the key, attaches it under its own name, and moves an unstarted ticket to the planner's state", async () => {
  const files = planFiles();
  const { fetch, requests } = linear([planning("backlog"), signed(1), done, signed(2), done, done], {
    "https://storage.example/upload-1?sig=1": { status: 200 }, "https://storage.example/upload-2?sig=1": { status: 200 },
  });
  await linearSource({ key: "lin_api_secret", fetch }).attachPlan!("NBF-1", files, "Planned");
  const puts = requests.filter((r) => r.init.method === "PUT");
  assert.deepEqual(puts.map((r) => r.url), ["https://storage.example/upload-1?sig=1", "https://storage.example/upload-2?sig=1"]);
  for (const put of puts) assertSignedHeaders(put.init);
  const bodies = requests.filter((r) => r.url === LINEAR_API).map((r) => JSON.parse(String(r.init.body)));
  assert.deepEqual(bodies.filter((b) => /attachmentCreate/.test(b.query)).map((b) => [b.variables.issueId, b.variables.title, b.variables.url]), [
    ["uuid-1", "NBF-1-0001-plan-fit-to-view.md", "https://uploads.linear.app/org/asset-1"],
    ["uuid-1", "NBF-1-adr-0001-zoom-anchor.md", "https://uploads.linear.app/org/asset-2"],
  ]);
  assert.deepEqual(bodies.filter((b) => /issueUpdate/.test(b.query)).map((b) => b.variables), [{ id: "uuid-1", stateId: "s-planned" }]);
});

/**
 * Checks the headers an upload to storage was sent with: the key is not among them, and the ones Linear signed are sent as they are.
 * @param init the request the upload was sent as
 */
function assertSignedHeaders(init: RequestInit): void {
  const headers = init.headers as Record<string, string>;
  assert.equal(headers.Authorization, undefined, "the key never goes to the storage address");
  assert.equal(headers["x-goog-content-length-range"], "1,100", "the headers Linear signed are sent as they are");
}

test("attachPlan() attaches nothing twice, so a cut-off attempt can be repeated", async () => {
  const files = planFiles();
  const { fetch, requests } = linear([planning("backlog", { url: "https://uploads.linear.app/org/asset-1", title: "NBF-1-0001-plan-fit-to-view.md" }), signed(2), done, done], {
    "https://storage.example/upload-2?sig=1": { status: 200 },
  });
  await linearSource({ key: "k", fetch }).attachPlan!("NBF-1", files, "Planned");
  const titles = requests.filter((r) => r.url === LINEAR_API).map((r) => JSON.parse(String(r.init.body))).filter((b) => /attachmentCreate/.test(b.query)).map((b) => b.variables.title);
  assert.deepEqual(titles, ["NBF-1-adr-0001-zoom-anchor.md"]);
});

test("attachPlan() leaves a started ticket's state alone, and any state when the planner names none", async () => {
  for (const [type, state] of [["started", "Planned"], ["backlog", null]] as const) await assertStateLeftAlone(type, state);
});

/** Checks that attaching a plan to a ticket in a `type` state, with the planner naming `state`, moves nothing. */
async function assertStateLeftAlone(type: string, state: string | null): Promise<void> {
  const [plan] = planFiles();
  const { fetch, requests } = linear([planning(type), signed(1), done], { "https://storage.example/upload-1?sig=1": { status: 200 } });
  await linearSource({ key: "k", fetch }).attachPlan!("NBF-1", [plan], state);
  assert.equal(requests.some((r) => r.url === LINEAR_API && /issueUpdate/.test(String(r.init.body))), false, `${type}, ${state}`);
}

test("attachPlan() says so when the storage refuses an upload, and attaches nothing for it", async () => {
  const [plan] = planFiles();
  const { fetch, requests } = linear([planning("backlog"), signed(1)], { "https://storage.example/upload-1?sig=1": { status: 403 } });
  await assert.rejects(linearSource({ key: "k", fetch }).attachPlan!("NBF-1", [plan], "Planned"), /the upload of NBF-1-0001-plan-fit-to-view\.md was refused \(403\)/);
  assert.equal(requests.some((r) => /attachmentCreate/.test(String(r.init.body ?? ""))), false);
});

test("attachPlan() rejects with the status Linear answered with, as data on the error, and the message as it was (A11-216)", async () => {
  const [plan] = planFiles();
  const unavailable = (async () => new Response("<html>upstream</html>", { status: 503 })) as unknown as typeof globalThis.fetch;
  const answered = await errorOrValue(linearSource({ key: "k", fetch: unavailable }).attachPlan!("NBF-1", [plan], "Planned"));
  assert.equal((answered as ErrorWithStatus).status, 503);
  assert.equal((answered as Error).message, "Linear answered 503: no JSON");
  const { fetch } = linear([planning("backlog"), signed(1)], { "https://storage.example/upload-1?sig=1": { status: 403 } });
  const refused = await errorOrValue(linearSource({ key: "k", fetch }).attachPlan!("NBF-1", [plan], "Planned"));
  assert.equal((refused as ErrorWithStatus).status, 403);
  assert.equal((refused as Error).message, "the upload of NBF-1-0001-plan-fit-to-view.md was refused (403)");
});

test("attachPlan() still attaches the plan when the ticket's team has no state of the planner's name, leaves the state alone and says so", async () => {
  const [plan] = planFiles();
  const { fetch, requests } = linear([planning("backlog"), signed(1), done], { "https://storage.example/upload-1?sig=1": { status: 200 } });
  const note = await linearSource({ key: "k", fetch }).attachPlan!("NBF-1", [plan], "Todo");
  assert.equal(note, "NBF-1's team has no state named Todo, so it stays in Backlog");
  assert.ok(requests.some((r) => /attachmentCreate/.test(String(r.init.body ?? ""))), "the plan is attached");
  assert.equal(requests.some((r) => /issueUpdate/.test(String(r.init.body ?? ""))), false);
});

test("attachPlan() says nothing when it did all it was asked", async () => {
  const [plan] = planFiles();
  const { fetch } = linear([planning("backlog"), signed(1), done, done], { "https://storage.example/upload-1?sig=1": { status: 200 } });
  assert.equal(await linearSource({ key: "k", fetch }).attachPlan!("NBF-1", [plan], "Planned"), null);
});

test("an attachment Linear answers with success false is a refusal, not an attached plan", async () => {
  const [plan] = planFiles();
  const { fetch } = linear([planning("backlog"), signed(1), notDone], { "https://storage.example/upload-1?sig=1": { status: 200 } });
  await assert.rejects(linearSource({ key: "k", fetch }).attachPlan!("NBF-1", [plan], "Planned"), /Linear did not attach NBF-1-0001-plan-fit-to-view\.md/);
});

test("detachPlan() removes a plan's upload as it comes to it, so one attachment Linear sends malformed does not keep the ones before it", async () => {
  const attachments = [{ id: "a-1", url: "https://uploads.linear.app/org/asset-1", title: "plan.md" }, { id: "a-2", url: null, title: "plan.md" }];
  const { fetch, requests } = linear([{ data: { issues: { nodes: [{ attachments: { nodes: attachments } }] } } }, { data: { attachmentDelete: { success: true } } }]);
  await assert.rejects(linearSource({ key: "k", fetch }).detachPlan!("NBF-1", ["plan.md"]), TypeError);
  assert.equal(requests.filter((r) => /attachmentDelete/.test(String(r.init.body))).length, 1);
});
