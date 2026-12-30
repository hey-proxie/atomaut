import assert from "node:assert/strict";
import { test } from "node:test";

import type { Unreadable } from "../../../lib/unreadable.types.ts";
import type { TicketSettings } from "../../../ticket-mode/settings/index.types.ts";
import { originChecks } from "./origin-rows.ts";

const SETTINGS = { clones: { "agent-org": "/r/agent-org", plugin: "/r/plugin", unread: "/r/unread" } } as unknown as TicketSettings;
const ORIGINS: Record<string, string> = { "/r/agent-org": "git@github.com:a11ign/agent-org.git", "/r/plugin": "https://github.com/hey-proxie/plugin.git", "/r/unread": "https://github.com/x/unread.git" };
const UNANSWERED = { unreadable: "the code host did not answer" };
const NAMES: Record<string, string | Unreadable> = { "a11ign/agent-org": "hey-proxie/atomaut", "hey-proxie/plugin": "Hey-Proxie/Plugin", "x/unread": UNANSWERED };
const originOf = (path: string) => ORIGINS[path];
const originReader = async () => originOf;
const nameReader = async (repository: string) => NAMES[repository];
const failingNameReader = async () => { throw new Error("down"); };

test("HEY-392: doctor warns of a clone whose origin redirects, with the new name, and of no other", async () => {
  const rows = await originChecks(SETTINGS, { cloneRemotes: originReader, currentRepositoryName: nameReader });
  assert.deepEqual(rows.map(({ name, ok, warning, detail, fix }) => ({ name, ok, warning, detail, fix })), [{
    name: "origin of agent-org", ok: true, warning: true,
    detail: "the origin of /r/agent-org names a11ign/agent-org, which is now hey-proxie/atomaut",
    fix: "if this board works that repository, run `git -C /r/agent-org remote set-url origin git@github.com:hey-proxie/atomaut.git`; else remove the clone from the host file",
  }]);
});

test("HEY-392: a name that cannot be read gives no row", async () => {
  assert.deepEqual(await originChecks(SETTINGS, { cloneRemotes: originReader, currentRepositoryName: failingNameReader }), []);
});

/** The name read of a `repository` that a rate limit refused: `x/unread` only. */
const unreadNameReader = async (repository: string) => (repository === "x/unread" ? { rateLimitedUntil: "2026-12-25T10:32:00Z" } : UNANSWERED);

/** The origin of a clone `path`, from `ORIGINS`. */
const originOfPath = (path: string) => ORIGINS[path];

const originsByPath = async () => originOfPath;

test("HEY-75: a name read that a rate limit refused is a warning that says when to ask again", async () => {
  const rows = await originChecks(SETTINGS, { cloneRemotes: originsByPath, currentRepositoryName: unreadNameReader });
  assert.deepEqual(rows.map(({ name, ok, warning, detail, fix }) => ({ name, ok, warning, detail, fix })), [{
    name: "origin of unread", ok: true, warning: true, detail: "could not check: rate limited, retry after 2026-12-25T10:32:00Z", fix: "run `atomaut doctor` again after that time",
  }]);
});
