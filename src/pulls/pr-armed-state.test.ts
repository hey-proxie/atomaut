// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads a host declaration written here
import { test } from "node:test";
import assert from "node:assert/strict";
import { boardAccounts } from "../board/board-accounts.ts";
import type { HostConfig } from "../host/host-config.types.ts";

const app = (slug: string) => ({ mode: "github-apps", slug });

test("HEY-305: the board's own accounts are its Apps' slugs, and no list of a person's logins", () => {
  const host = { github: { identity: { scheduler: app("x-scheduler"), workers: app("x-workers"), managers: app("x-managers"), reviewer: app("x-reviewer") } }, gh: { workers: "/none", leads: "/none" } } as unknown as HostConfig;
  assert.deepEqual(boardAccounts(host), ["x-scheduler", "x-workers", "x-managers", "x-reviewer"]);
  assert.deepEqual(boardAccounts(null), [], "a host with no declaration has none, so everyone is a person");
});
