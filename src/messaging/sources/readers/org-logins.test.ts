import assert from "node:assert/strict";
import { test } from "node:test";

import { ORG_ACCOUNT_LOGINS, ORG_APP_SLUGS, ORG_LOGINS } from "./org-logins.ts";

test("the org's logins are its three accounts and its three Apps, each App in all three spellings -- `<slug>[bot]`, `<slug>` and `app/<slug>` -- and no lookalike", () => {
  assert.deepEqual([...ORG_ACCOUNT_LOGINS], ["a11ign-ai-workers", "a11ign-ai-leads", "a11ign-bot"], "the three accounts, pinned");
  assert.deepEqual([...ORG_APP_SLUGS], ["a11ign-scheduler", "a11ign-workers", "a11ign-managers"], "the three Apps, pinned");
  assert.deepEqual([...ORG_LOGINS], [...ORG_ACCOUNT_LOGINS, ...ORG_APP_SLUGS.flatMap((slug) => [`${slug}[bot]`, slug, `app/${slug}`])]);
});
