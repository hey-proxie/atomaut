// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr, git and the clock are all injected; nothing is spawned
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadReviewerGate } from "../../../src/ticket-mode/reviewer-port/reviewer-port.ts";
import { PR_URL, claiming, ghFor, herdr, atomicReviewerPort } from "./port-fixture.ts";
import type { TrustingPortOptions } from "./codex-trust-start.types.ts";

/**
 * A port whose Codex trust is `answer` for the root `rootOf` finds, with the order in which the trust, the claim and the spawn happened.
 * @param options the repository root and the trust answer
 * @param options.bare whether the checkout has no clone root (a bare repository), so there is nothing to trust, where the repository root is `/repos/alpha`
 * @param options.answer what Codex answers when asked to trust a root
 */
function trustingPort({ bare = false, answer }: TrustingPortOptions) {
  const herd = herdr(new Map());
  const fake = ghFor({ head: "h1" });
  const events: string[] = [];
  const logged: string[] = [];
  const asked: string[] = [];
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(fake),
    spawn: async (order) => { events.push(`spawn (${fake.pr.statuses?.length ?? 0} claim statuses)`); return { label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }; },
    checkout: async () => ({ path: "/work/pr-7", head: "h1" }),
    codexTrust: { rootOf: async (tree) => { asked.push(tree); return bare ? null : "/repos/alpha"; }, ensure: (found) => { events.push(`trust ${found} (${fake.pr.statuses?.length ?? 0} claim statuses)`); return answer(found); }, log: (line) => { logged.push(line); } } });
  return { port, events, logged, asked, herd, statuses: () => fake.pr.statuses ?? [] };
}

test("A11-221: an untrusted host repository is trusted before the reviewer launches: the checkout's clone root is trusted before the claim is written and before the spawn", async () => {
  await loadReviewerGate();
  const made = trustingPort({ answer: (root) => ({ kind: "added", root, file: "/home/me/.codex/config.toml" }) });
  assert.deepEqual(await made.port.start({ pr: PR_URL, head: "h1" }), { label: "reviewer-7" });
  assert.deepEqual(made.asked, ["/work/pr-7"], "the clone root is found from the checkout");
  assert.deepEqual(made.events, ["trust /repos/alpha (0 claim statuses)", "spawn (1 claim statuses)"]);
  assert.deepEqual(made.logged, [`codex now trusts /repos/alpha: the reviewer of ${PR_URL} starts in it`]);
});

test("A11-221: a repository Codex already has an entry for starts silently, as does a root the host file does not name and a checkout with no clone root", async () => {
  await loadReviewerGate();
  const present = trustingPort({ answer: (root) => ({ kind: "present", root, file: "/c", level: "untrusted" }) });
  assert.deepEqual(await present.port.start({ pr: PR_URL, head: "h1" }), { label: "reviewer-7" });
  const outside = trustingPort({ answer: (root) => ({ kind: "not-host", root, reason: "not named" }) });
  assert.deepEqual(await outside.port.start({ pr: PR_URL, head: "h1" }), { label: "reviewer-7" });
  const rootless = trustingPort({ bare: true, answer: () => { throw new Error("nothing to trust"); } });
  assert.deepEqual(await rootless.port.start({ pr: PR_URL, head: "h1" }), { label: "reviewer-7" });
  assert.deepEqual([present.logged, outside.logged, rootless.logged], [[], [], []]);
});

test("A11-221: a Codex config that cannot be used refuses the start, naming the file, and no claim is written, no reviewer spawned, no prompt sent", async () => {
  await loadReviewerGate();
  const made = trustingPort({ answer: () => ({ kind: "refused", file: "/home/me/.codex/config.toml", reason: "/home/me/.codex/config.toml does not parse as TOML" }) });
  const started = await made.port.start({ pr: PR_URL, head: "h1" });
  assert.equal("refusal" in started ? started.refusal : "", `no reviewer for ${PR_URL}: /home/me/.codex/config.toml does not parse as TOML`);
  assert.deepEqual(made.events, ["trust /repos/alpha (0 claim statuses)"]);
  assert.deepEqual(made.statuses(), [], "no claim is written");
  assert.equal(made.herd.calls.some((arguments_) => arguments_.includes("prompt")), false);
});
