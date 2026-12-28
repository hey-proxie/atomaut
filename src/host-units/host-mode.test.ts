import assert from "node:assert/strict";
import { test } from "node:test";

import { parseHostConfig } from "../host/host-config.ts";
import { hostModeOf } from "./host-mode.ts";

const HOST = {
  schema: 1, home: "/home/agent", binDir: "/home/agent/.local/bin", stateDir: "/state", primary: "app", projects: [{ id: "app", checkout: "/home/agent/app" }],
  gh: { workers: "/home/agent/workers", leads: "/home/agent/leads", leadsHeader: [], leadsWorkspaces: [] }, tickets: {},
};
const host = (over: Record<string, unknown> = {}) => parseHostConfig(JSON.stringify({ ...HOST, ...over }), "host-mode test host.json");

/** A disk that holds the paths of `present`, cannot be asked about those of `unreadable`, and nothing else. */
const disk = (present: readonly string[] = [], unreadable: readonly string[] = []) => (path: string) => {
  if (unreadable.includes(path)) throw Object.assign(new Error("denied"), { code: "EACCES" });
  if (!present.includes(path)) throw Object.assign(new Error("none"), { code: "ENOENT" });
};
const LEDGER = "/state/wake-ledger";
const ORG_SESSION_DIR = "/home/agent/.config/herdr/sessions/org";

test("HEY-296: a tickets block with no wake ledger and no herdr `org` session is a tickets host", () => {
  assert.equal(hostModeOf(host(), { env: {}, stat: disk() }).mode, "tickets");
});

test("HEY-296: each sign of an org, and each doubt, gives `org`", () => {
  const modes = [
    hostModeOf(host({ tickets: undefined }), { env: {}, stat: disk() }),
    hostModeOf(host(), { env: {}, stat: disk([LEDGER]) }),
    hostModeOf(host(), { env: {}, stat: disk([ORG_SESSION_DIR]) }),
    hostModeOf(host(), { env: {}, stat: disk([], [LEDGER]) }),
    hostModeOf(host(), { env: {}, stat: disk([], [ORG_SESSION_DIR]) }),
  ].map((reading) => reading.mode);
  assert.deepEqual(modes, ["org", "org", "org", "org", "org"]);
});

test("HEY-296: the declared `mode` wins over what the host has done", () => {
  assert.equal(hostModeOf(host({ mode: "org" }), { env: {}, stat: disk() }).mode, "org");
  assert.equal(hostModeOf(host({ mode: "tickets", tickets: undefined }), { env: {}, stat: disk([LEDGER, ORG_SESSION_DIR]) }).mode, "tickets");
});

test("HEY-296: a `mode` that is neither word is refused, naming the field", () => {
  assert.throws(() => host({ mode: "ticket" }), /mode.*"ticket" is not one of "org", "tickets"/s);
});
