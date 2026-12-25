// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN here against a stub `gh-real` (`A11Y_GH_REAL`) and a stub minter (`A11Y_APP_NODE`/`A11Y_APP_TOKEN_SCRIPT`); the stub records every call it receives, so "GitHub was not asked" is read off a file the stub did not write, and no `gh` starts and nothing reaches the network.
/**
 * An installation token is refused `GET /user` with a 403, so the wrapper answers `api user` from the role's declared slug instead. `host-config.ts` resolves the project's checkout from `ATOMAUT_HOST` at import, so the host file is named before that module is imported.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderedFor, parse, APP, HostConfigRefusal, roleIdentity } from "./gh-identity.test.support.ts";

const refusalField = (extra: Record<string, unknown>) => {
  try { parse(extra); return "not refused"; } catch (error) { return error instanceof HostConfigRefusal ? error.field : `not a refusal: ${error}`; }
};

test("#791: `slug` is read when the role declares one and is simply absent when it does not", () => {
  const host = parse({ github: { identity: { workers: { ...APP, slug: "a11ign-workers" }, scheduler: APP } } });
  assert.deepEqual(roleIdentity(host, "workers"), { ...APP, slug: "a11ign-workers" });
  assert.deepEqual(roleIdentity(host, "scheduler"), APP, "no `slug` key at all, not an empty one: a declaration from before this reads as it did");
});

test("#791: a `slug` that is not one is refused BY FIELD NAME: the `[bot]` suffix, a path, a blank, a number; and one under `user-accounts`", () => {
  const role = (value: unknown) => ({ github: { identity: { workers: value } } });
  const named = (slug: unknown) => refusalField(role({ ...APP, slug }));
  assert.equal(named("a11ign-workers[bot]"), "github.identity.workers.slug", "the wrapper appends `[bot]`, so a written one would answer `x[bot][bot]`");
  assert.equal(named("a11ign/workers"), "github.identity.workers.slug");
  assert.equal(named(""), "github.identity.workers.slug");
  assert.equal(named(" a11ign "), "github.identity.workers.slug");
  assert.equal(named("-a11ign"), "github.identity.workers.slug");
  assert.equal(named(5267128), "github.identity.workers.slug");
  assert.equal(refusalField(role({ mode: "user-accounts", slug: "a11ign-workers" })), "github.identity.workers.slug", "a slug named under user-accounts would be ignored");
  assert.equal(named("a11ign-workers"), "not refused", "POSITIVE CONTROL: the valid form is not refused by any of the above");
});

test("#791: the rendered wrapper carries each role's slug beside its app, and an empty one for a role declared without", () => {
  const arms = renderedFor(parse({ github: { identity: { workers: { ...APP, slug: "a11ign-workers" }, managers: APP } } })).split("\n");
  assert.match(arms.find((arm) => arm.startsWith("    workers) app_id=")) ?? "", /app_slug='a11ign-workers' ;;$/);
  assert.match(arms.find((arm) => arm.startsWith("    managers) app_id=")) ?? "", /app_slug='' ;;$/);
});
