// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN here against a stub `gh-real` (`A11Y_GH_REAL`) and a stub minter (`A11Y_APP_NODE`/`A11Y_APP_TOKEN_SCRIPT`); no `gh` starts and nothing reaches the network or any account's config. a11ign/a11ign#5044 step 1 (agent-org#955): `reviewer` IS A FOURTH ROLE IN `github.identity`, AND NOTHING CHANGES UNTIL A HOST DECLARES IT.
/**
 * The reviewer App's role is unchanged until a host declares it.
 * `A11Y_APP_ROLES` is not overridden: overriding it would test the override and not the host's rendered wrapper.
 * This file writes no host config of its own: a bare one is refused when wake.ts imports, so the host comes from the run.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { tokenPath } from "../../gh/app-token-cache.ts";
import { wrapperRoles } from "../../../plugins/github/wrapper.ts";
import { APP_ROLE_LANE_OWNER } from "../../ownership/lane-ownership.ts";
import { GITHUB_ROLES, HostConfigRefusal, roleIdentity } from "../../host/host-config.ts";
import { REVIEWER_APP, parse, REVIEWER_ROLE, renderedFor } from "./reviewer-app-role.test.support.ts";
import type { CaughtParseError } from "./reviewer-app-role.types.ts";

/** The error the host reader throws for `extra`, or null when it accepts the host. */
const thrownByParse = (extra: Record<string, unknown>): CaughtParseError | null => {
  try { parse(extra); return null; } catch (error) { return { error }; }
};

const refusalField = (extra: Record<string, unknown>) => {
  const outcome = thrownByParse(extra);
  if (outcome === null) return "not refused";
  const { error } = outcome;
  return error instanceof HostConfigRefusal ? error.field : `not a refusal: ${error}`;
};

test("#955: `reviewer` is a role `github.identity` accepts, `user-accounts` unless a host says otherwise, and the other three are unmoved", () => {
  assert.deepEqual([...GITHUB_ROLES], ["scheduler", "workers", "managers", "reviewer"]);
  assert.equal(REVIEWER_ROLE, "reviewer", "the wake side names the role the declaration spells");
  const unsaid = GITHUB_ROLES.map((role) => roleIdentity(parse({}), role).mode);
  assert.deepEqual(unsaid, ["user-accounts", "user-accounts", "user-accounts", "user-accounts"],
    "a host that says nothing is user-accounts for the reviewer, as for every role");
  const declared = parse({ github: { identity: { reviewer: REVIEWER_APP } } });
  assert.deepEqual(roleIdentity(declared, "reviewer"), REVIEWER_APP);
  assert.deepEqual(GITHUB_ROLES.filter((role) => roleIdentity(declared, role).mode === "github-apps"), ["reviewer"], "only the role that was named moved");
  assert.deepEqual(wrapperRoles(renderedFor(declared)), ["reviewer"]);
  const bare = parse({});
  assert.deepEqual(wrapperRoles(renderedFor(bare)), [], "NEGATIVE CONTROL: nothing declared renders no app role, so the wrapper takes none of the app paths");
});

/**
 * Asserts that the reader refuses `extra`, and that the refusal's text names all four roles.
 * @param extra the github.identity entries to parse
 */
function assertRefusalNamesRoles(extra: Record<string, unknown>): void {
  try {
    parse(extra);
    assert.fail("the typo was accepted");
  } catch (error) {
    assert.match((error as Error).message, /scheduler, workers, managers, reviewer\b/, "the refusal's text names all four roles");
  }
}

/**
 * The github.identity document that declares one role as `value`.
 * @param value the role's declared settings
 * @param name the role the document declares
 */
const declaringRole = (value: unknown, name: string) => ({ github: { identity: { [name]: value } } });

test("#955: a typo of the role is still refused by FIELD NAME, and a half-flipped reviewer is refused as any role's is", () => {
  assert.equal(refusalField(declaringRole(REVIEWER_APP, "reviewers")), "github.identity.reviewers", "a typo would leave the reviewer on the account while looking migrated");
  assert.equal(refusalField(declaringRole(REVIEWER_APP, "Reviewer")), "github.identity.Reviewer");
  assert.equal(refusalField(declaringRole({ mode: "user-accounts", appId: "1" }, "reviewer")), "github.identity.reviewer.appId");
  assert.equal(refusalField(declaringRole({ mode: "github-apps", appId: "1" }, "reviewer")), "github.identity.reviewer.keyPath");
  assert.equal(refusalField(declaringRole(REVIEWER_APP, "reviewer")), "not refused", "POSITIVE CONTROL: the valid form is not refused by any of the above");
  assertRefusalNamesRoles(declaringRole(REVIEWER_APP, "reviewers"));
});

test("#955: the reviewer App owns no review-only lane, and its token is cached in a file of its own beside the other roles'", () => {
  assert.equal(APP_ROLE_LANE_OWNER.reviewer, null, "a reviewer App only reviews; it authors no pull request");
  assert.equal(tokenPath("/cache", "reviewer"), "/cache/reviewer.token");
  assert.notEqual(tokenPath("/cache", "reviewer"), tokenPath("/cache", "workers"), "one role's refresh never races another's");
});
