// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `gh` is a recorded `exec` or an injected runner; nothing reaches GitHub
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { REVIEW_CLAIM_CONTEXT as CORE_CONTEXT } from "../../../src/ticket-port/review-claim.ts";
import { fakePluginDeps as fakePluginDependencies } from "../../../src/plugins/fakes/deps.ts";
import { create } from "../index.ts";
import { GhFailure } from "../gh.ts";
import { REVIEW_CLAIM_CONTEXT, readReviewClaims, reasonOf, writeReviewClaim } from "./review-claims.ts";
import type { ClaimCall } from "./review-claims.types.ts";

const refused = (arguments_: string[]) => new GhFailure(arguments_, { status: 1, stdout: "", stderr: "gh: Resource not accessible by integration (HTTP 403)\n{\"message\":\"Resource not accessible by integration\"}\n" });

test("the entries are read as one line per status, past the wrapper's read cache, and a status is written with the claim's state, context and description", async () => {
  const calls: string[][] = [];
  const gh = async (arguments_: string[]) => {
    calls.push(arguments_);
    if (arguments_.includes("--method")) return "";
    return `7\t2026-10-20T12:00:00Z\tclaimed by work at 2026-10-20T12:00:00.000Z, lease 60 min\n8\t2026-10-20T12:05:00Z\tconvinced by laptop at 2026-10-20T12:05:00Z\n`;
  };
  assert.deepEqual(await readReviewClaims("a11ign/agent-org", "abc", gh), { entries: [
    { id: 7, description: "claimed by work at 2026-10-20T12:00:00.000Z, lease 60 min", created: Date.parse("2026-10-20T12:00:00Z") },
    { id: 8, description: "convinced by laptop at 2026-10-20T12:05:00Z", created: Date.parse("2026-10-20T12:05:00Z") },
  ] });
  const [arguments_] = calls;
  const header = arguments_.indexOf("-H");
  assert.ok(header !== -1 && arguments_[header + 1] === "Cache-Control: no-cache", `A11-172: the call carries -H "Cache-Control: no-cache": ${arguments_.join(" ")}`);
  assert.ok(arguments_.includes("--paginate") && arguments_.includes("repos/a11ign/agent-org/commits/abc/statuses?per_page=100"), "and is still the paginated listing");
  assert.equal(await writeReviewClaim({ repository: "a11ign/agent-org", head: "abc", description: "claimed by work at x, lease 60 min", environment: {} }, gh), null);
  assert.deepEqual(calls[1], ["api", "--method", "POST", "repos/a11ign/agent-org/statuses/abc", "--silent", "-f", "state=success", "-f", `context=${REVIEW_CLAIM_CONTEXT}`, "-f", "description=claimed by work at x, lease 60 min"]);
});

test("a head with no claim reads as no entries, which is not a failure to read", async () => {
  assert.deepEqual(await readReviewClaims("a11ign/agent-org", "abc", async () => ""), { entries: [] });
});

test("A11-172: a read or a write GitHub refuses says GitHub's reason, the first line gh printed, and the command's own message only when gh printed none", async () => {
  assert.deepEqual(await readReviewClaims("a11ign/agent-org", "abc", async (arguments_) => { throw refused(arguments_); }), { unreadable: "gh: Resource not accessible by integration (HTTP 403)" });
  assert.equal(await writeReviewClaim({ repository: "a11ign/agent-org", head: "abc", description: "d", environment: {} }, async (arguments_) => { throw refused(arguments_); }), "gh: Resource not accessible by integration (HTTP 403)");
  assert.equal(reasonOf(new GhFailure(["api", "x"], { status: 1, stdout: "", stderr: "\n  \n" })), "Command failed: gh api x");
  assert.equal(reasonOf(new Error("connect ETIMEDOUT\nat somewhere")), "connect ETIMEDOUT");
});

test("the code host reads the claim as the process's own account and writes it with the environment the reviewer role is given laid over", async () => {
  const calls: ClaimCall[] = [];
  const host = create({}, fakePluginDependencies({ execAsync: async (_file, arguments_, options) => { calls.push({ args: arguments_, env: options?.env }); return { status: 0, stdout: "", stderr: "" }; } }));
  assert.deepEqual(await host.readReviewClaims("a11ign/agent-org", "abc"), { entries: [] });
  assert.equal(await host.writeReviewClaim({ repository: "a11ign/agent-org", head: "abc", description: "d", environment: { GH_CONFIG_DIR: "/home/agent/reviewer/gh" } }), null);
  assert.deepEqual(calls.map(({ env }) => env), [{}, { GH_CONFIG_DIR: "/home/agent/reviewer/gh" }]);
});

test("a write GitHub refuses through the code host is answered as its reason, and nothing is thrown", async () => {
  const host = create({}, fakePluginDependencies({ execAsync: async () => ({ status: 1, stdout: "", stderr: "gh: HTTP 422\n" }) }));
  assert.equal(await host.writeReviewClaim({ repository: "a11ign/agent-org", head: "abc", description: "d", environment: {} }), "gh: HTTP 422");
  assert.deepEqual(await host.readReviewClaims("a11ign/agent-org", "abc"), { unreadable: "gh: HTTP 422" });
});

test("the context is one spelling with core's protocol and with the verdict door, which writes the verdict over the claim", () => {
  assert.equal(REVIEW_CLAIM_CONTEXT, CORE_CONTEXT);
  const door = readFileSync(fileURLToPath(new URL("../reviewer/pr-review-verdict.sh", import.meta.url)), "utf8");
  assert.match(door, new RegExp(`^CLAIM_CONTEXT=${REVIEW_CLAIM_CONTEXT}$`, "m"));
});
