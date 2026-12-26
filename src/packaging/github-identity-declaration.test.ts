// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a source test of the host file's reader: nothing reaches `gh`, a program or the network
/**
 * `host-config.ts` resolves the project's checkout at import, and this file may run from a directory in no project: the dynamic imports of `host-config.ts` and `project-config.ts` below must stay after the host file is written, because a static import is hoisted above it and refused.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectoryForFile } from "./../lib/temporary-fixture.ts";

const SETUP = temporaryDirectoryForFile("github-identity-declaration-setup-");
writeFileSync(join(SETUP, "host.json"), JSON.stringify({ projects: [{ id: "p", checkout: SETUP }], primary: "p" }));
process.env.ATOMAUT_HOST ??= join(SETUP, "host.json");
const { GITHUB_ROLES, HostConfigRefusal, parseHostConfig, roleIdentity } = await import("../host/host-config.ts");
const { SUPPORTED_SCHEMA } = await import("../project/project-config.ts");

const HOST = {
  schema: SUPPORTED_SCHEMA, home: "/home/h", binDir: "/home/h/bin", primary: "p", projects: [{ id: "p", checkout: "/home/h/p" }],
  gh: { workers: "/home/h/workers", leads: "/home/h/leads", leadsHeader: [], leadsWorkspaces: [] },
};
const parse = (extra: Record<string, unknown>) => parseHostConfig(JSON.stringify({ ...HOST, ...extra }), "host.json");
const refusalField = (extra: Record<string, unknown>) => {
  try {
    parse(extra);
    return "not refused";
  } catch (error) { return error instanceof HostConfigRefusal ? error.field : `not a refusal: ${error}`; }
};
const SCHEDULER_APP = { mode: "github-apps", appId: "123456", keyPath: "/home/h/.config/agent-org/apps/a11ign-scheduler.pem" };
const role = (value: unknown, name = "scheduler") => ({ github: { identity: { [name]: value } } });

test("#4900: a host that says nothing about `github` is `user-accounts` for every role, and an app on one role leaves the others there", () => {
  const roles = GITHUB_ROLES;
  assert.deepEqual(roles.map((r) => roleIdentity(parse({}), r).mode), ["user-accounts", "user-accounts", "user-accounts", "user-accounts"]);
  assert.deepEqual(roles.map((r) => roleIdentity(parse({ github: {} }), r).mode), ["user-accounts", "user-accounts", "user-accounts", "user-accounts"]);
  const mixed = parse({ github: { identity: { scheduler: SCHEDULER_APP, workers: { mode: "user-accounts" } } } });
  assert.deepEqual(roles.map((r) => roleIdentity(mixed, r).mode), ["github-apps", "user-accounts", "user-accounts", "user-accounts"], "the per-role mix");
  assert.deepEqual(roleIdentity(mixed, "scheduler"), SCHEDULER_APP);
});

test("#4900: an app id written as the integer a hand-written file holds is read as its string; an installation id is kept", () => {
  const host = parse({ github: { identity: { workers: { ...SCHEDULER_APP, appId: 987, installationId: 55 } } } });
  assert.deepEqual(roleIdentity(host, "workers"), { ...SCHEDULER_APP, appId: "987", installationId: "55" });
});

test("#4900: the declaration is refused by FIELD NAME: a role that is not one, a missing id or key, a relative key, a half-flipped role", () => {
  assert.equal(refusalField(role(SCHEDULER_APP, "worker")), "github.identity.worker", "a typo would leave a role on the shared account looking migrated");
  assert.equal(refusalField(role({ mode: "github-app" })), "github.identity.scheduler.mode");
  assert.equal(refusalField(role({ mode: "github-apps", keyPath: SCHEDULER_APP.keyPath })), "github.identity.scheduler.appId");
  assert.equal(refusalField(role({ mode: "github-apps", appId: "1" })), "github.identity.scheduler.keyPath");
  assert.equal(refusalField(role({ ...SCHEDULER_APP, keyPath: "keys/a.pem" })), "github.identity.scheduler.keyPath");
  assert.equal(refusalField(role({ ...SCHEDULER_APP, appId: "a b" })), "github.identity.scheduler.appId");
  assert.equal(refusalField(role({ mode: "user-accounts", appId: "1" })), "github.identity.scheduler.appId", "an app named under user-accounts would be ignored");
  assert.equal(refusalField({ github: "github-apps" }), "github");
  assert.equal(refusalField(role(SCHEDULER_APP)), "not refused", "POSITIVE CONTROL: the valid form is not refused by any of the above");
});
