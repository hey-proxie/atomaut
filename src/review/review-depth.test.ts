/**
 * #4635: review depth. A fake `fetch`, a fake `readKey` and a fake diagnostic only: no network, no real key, no corpus.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- nothing here calls `gh`; every dependency is injected
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHostConfig } from "../host/host-config.ts";
import { depthLine, fullByCode, raiseDepth, reviewDepth } from "./review-depth.ts";
import type { CountedFetch, DepthState, RecordedCall, ReviewDepthTestOptions, ScriptedAnswers } from "./review-depth.types.ts";
import { freshState } from "../routes/triage-provider.ts";
import { compareCodeUnits } from "../org-health/code-unit-order.ts";

const HOST = JSON.stringify({
  schema: 1, home: "/h", binDir: "/h/bin", primary: "a", projects: [{ id: "a", checkout: "/h/a" }],
  gh: { workers: "/h/w", leads: "/h/l", leadsHeader: [], leadsWorkspaces: [] },
});
const hostWith = (triage?: unknown) => parseHostConfig(triage === undefined ? HOST : JSON.stringify({ ...JSON.parse(HOST), triage }));
const JEV = { provider: "jev", keyPath: "/fake/key", minConfidence: 0.9 };
const state = (paths: string[], extra: Partial<DepthState> = {}): DepthState => ({ paths, added: 10, removed: 2, title: "a change", ...extra });

/**
 * The depth the reviewer is told when the provider gives these answers about these paths.
 * @param answers the provider's answers to the three questions
 * @param paths the changed paths
 */
const depthWithAnswers = async (answers: ScriptedAnswers, paths: string[]) => {
  const out = await reviewDepth(state(paths), dependencies({ fetch: provider(answers).fn }));
  return out.depth;
};

function provider(scripted: ScriptedAnswers, confidence = 0.95) {
  const calls: RecordedCall[] = [];
  const function_ = (async (_url: string, init: any) => {
    calls.push({ body: JSON.parse(init.body) });
    const answers = Object.fromEntries(Object.entries(scripted).map(([k, choice]) => [k, { type: "choice", choice, probabilities: {}, confidence }]));
    return { ok: true, status: 200, json: async () => ({ answers }) };
  }) as unknown as typeof fetch;
  return { fn: function_, calls };
}
const dependencies = ({ fetch: fetchStub, triage = JEV, enabled = true }: ReviewDepthTestOptions = {}) => ({
  host: hostWith(triage), fetch: fetchStub, readKey: () => "k", state: freshState(), diagnostic: () => {}, switches: { "review-depth": enabled } as const,
});
const unasked = (): CountedFetch => { const o = { calls: 0, fn: (async () => { o.calls++; throw new Error("asked"); }) as unknown as typeof fetch }; return o; };

async function assertRiskyPathIsFull(path: string): Promise<void> {
  const net = unasked();
  const out = await reviewDepth(state([path, "README.md"]), dependencies({ fetch: net.fn }));
  assert.deepEqual([path, out.depth, out.by, net.calls], [path, "full", "code", 0]);
}

async function assertNormalAndAsksNobody(name: string, make: (fetchStub: typeof fetch) => ReturnType<typeof dependencies>): Promise<void> {
  const net = unasked();
  const out = await reviewDepth(state(["README.md"]), make(net.fn));
  assert.deepEqual([name, out.depth, out.by, net.calls], [name, "normal", "none", 0]);
}

test("code decides first: each risky path is full and nobody is asked, with a negative control", async () => {
  const risky = [".github/workflows/ci.yml", "src/auth.ts", "src/lib/token-store.ts", "SECURITY.md", ".claude/rules/agent-practices.md", "packages/x/SECURITY.md"];
  for (const path of risky) {
    await assertRiskyPathIsFull(path);
  }
  for (const path of ["src/author-list.ts", "src/tokenizer.ts", "docs/guide.md", "src/wake.ts"]) assert.equal(fullByCode(state([path])), undefined, path);
});

test("a Closes with a gate-bearing path is full, and one without is not", async () => {
  const net = unasked();
  const out = await reviewDepth(state(["README.md"], { closesPaths: [".github/workflows/ci.yml"] }), dependencies({ fetch: net.fn }));
  assert.deepEqual([out.depth, out.by, net.calls], ["full", "code", 0]);
  assert.equal(fullByCode(state(["README.md"], { closesPaths: ["src/wake.ts"] })), undefined);
});

test("provider-absent, key-missing and use-switched-off are normal, and ask nobody", async () => {
  const cases: [string, (fetchStub: typeof fetch) => ReturnType<typeof dependencies>][] = [
    ["no triage block", (fetchStub) => ({ ...dependencies({ fetch: fetchStub }), host: hostWith() })],
    ["provider none", (fetchStub) => dependencies({ fetch: fetchStub, triage: { provider: "none" } })],
    ["switched off", (fetchStub) => dependencies({ fetch: fetchStub, enabled: false })],
    ["key missing", (fetchStub) => ({ ...dependencies({ fetch: fetchStub }), readKey: () => { throw new Error("ENOENT /fake/key"); } })],
  ];
  for (const [name, make] of cases) {
    await assertNormalAndAsksNobody(name, make);
  }
});

test("provider-on: docs or tests only is light, a behaviour change is normal, a behaviour-changing deletion is full", async () => {
  assert.equal(await depthWithAnswers({ docsOrTestsOnly: "yes", changesBehaviour: "no", deletesCode: "no" }, ["docs/a.md", "src/x.test.ts"]), "light");
  assert.equal(await depthWithAnswers({ docsOrTestsOnly: "no", changesBehaviour: "yes", deletesCode: "no" }, ["src/x.ts"]), "normal");
  assert.equal(await depthWithAnswers({ docsOrTestsOnly: "no", changesBehaviour: "yes", deletesCode: "yes" }, ["src/x.ts"]), "full");
  assert.equal(await depthWithAnswers({ docsOrTestsOnly: "no", changesBehaviour: "no", deletesCode: "yes" }, ["src/x.ts"]), "normal");
});

test("the provider cannot lighten a diff that holds code: a docs-only claim over src/x.ts is normal", async () => {
  const out = await reviewDepth(state(["docs/a.md", "src/x.ts"]), dependencies({ fetch: provider({ docsOrTestsOnly: "yes", changesBehaviour: "no", deletesCode: "no" }).fn }));
  assert.deepEqual([out.depth, out.by], ["normal", "none"]);
});

test("low confidence, a refusal, a timeout and a throw are normal, never light", async () => {
  const light: ScriptedAnswers = { docsOrTestsOnly: "yes", changesBehaviour: "no", deletesCode: "no" };
  const runs: [string, typeof fetch][] = [
    ["under the floor", provider(light, 0.5).fn],
    ["HTTP 503", (async () => ({ ok: false, status: 503 })) as unknown as typeof fetch],
    ["throws", (async () => { throw new Error("down"); }) as unknown as typeof fetch],
  ];
  for (const [name, fetchStub] of runs) {
    const out = await reviewDepth(state(["docs/a.md"]), dependencies({ fetch: fetchStub }));
    assert.equal(out.depth, "normal", name);
  }
  const hang = (async () => new Promise(() => {})) as unknown as typeof fetch;
  const hung = await reviewDepth(state(["docs/a.md"]), { ...dependencies({ fetch: hang }), timeoutMs: 20 });
  assert.equal(hung.depth, "normal");
});

test("the request carries a trimmed state: no body, at most 40 paths, a clipped title", async () => {
  const net = provider({ docsOrTestsOnly: "no", changesBehaviour: "yes", deletesCode: "no" });
  const paths = Array.from({ length: 60 }, (_, i) => `src/f${i}.ts`);
  await reviewDepth(state(paths, { title: "t".repeat(500), closesPaths: ["src/row-region.ts"] }), dependencies({ fetch: net.fn }));
  const sent = net.calls[0].body.state;
  assert.deepEqual(Object.keys(sent).toSorted(compareCodeUnits), ["added", "pathCount", "paths", "removed", "title"]);
  assert.deepEqual([sent.paths.length, sent.pathCount, sent.title.length], [40, 60, 120]);
});

test("a reviewer may raise the depth and never lower it", () => {
  assert.equal(raiseDepth("normal", "full"), "full");
  assert.equal(raiseDepth("full", "light"), "full");
  assert.equal(raiseDepth("light", "light"), "light");
  assert.match(depthLine("full"), /^Review depth: full .*never lower it\.$/);
  assert.match(depthLine("light"), /^Review depth: light\. You may raise it/);
});
