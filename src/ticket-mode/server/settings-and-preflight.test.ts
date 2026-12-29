/**
 * Tests of the preflight notice that says why runs are held, and of the ticket settings the board reads and saves.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { QueueView } from "../queue-view/queue-view.ts";
import type { View } from "../settings-view/settings-view.types.ts";
import { board, epicBoard } from "./board-fixture.ts";
import type { QueueChildrenView } from "./queue-requests.types.ts";
import type { SettingsPreview } from "./settings-and-preflight.types.ts";

test("preflight: the queue the page reads says why runs are held, in every answer that carries the queue, and null while none is", async () => {
  const served = board();
  const [, calm] = await served.api("GET", "/api/queue", { body: {} }) as [number, QueueView];
  assert.equal(calm.held, null);
  served.hold({ name: "fontawesome login", reason: "EXPIRED: run assume repo-resources", since: 5 });
  const [, held] = await served.api("GET", "/api/queue", { body: {} }) as [number, QueueView];
  assert.deepEqual(held.held, { name: "fontawesome login", reason: "EXPIRED: run assume repo-resources", since: 5 });
  assert.ok(Array.isArray(held.entries), "the queue itself is still there");
  const [, queued] = await served.api("POST", "/api/queue", { body: { keys: ["VE-9"], model: "opus", effort: "high" } }) as [number, QueueView];
  assert.equal(queued.held?.name, "fontawesome login", "an answer to a queue change carries it too, so the banner does not flicker");
});

test("preflight: the answer to Queue its children carries why runs are held, as every other answer with the queue does", async () => {
  const served = epicBoard(async () => new Map());
  await served.api("GET", "/api/tickets", { body: {} });
  const [, calm] = await served.api("POST", "/api/queue-children", { body: { key: "A11-24", model: "opus", effort: "high" } }) as [number, QueueChildrenView];
  assert.equal(calm.queue.held, null);
  served.hold({ name: "fontawesome login", reason: "EXPIRED: run assume repo-resources", since: 5 });
  const [, held] = await served.api("POST", "/api/queue-children", { body: { key: "A11-24", model: "opus", effort: "high" } }) as [number, QueueChildrenView];
  assert.deepEqual(held.queue.held, { name: "fontawesome login", reason: "EXPIRED: run assume repo-resources", since: 5 });
  assert.ok(Array.isArray(held.queue.entries), "the queue itself is still there");
});

test("preflight: every answer that carries the queue carries the held state, so the notice cannot flicker off after an action", async () => {
  const served = epicBoard(async () => new Map());
  served.hold({ name: "disk", reason: "only 2 GB free", since: 5 });
  await served.api("GET", "/api/tickets", { body: {} });
  const answers: [string, string, Record<string, unknown>][] = [
    ["GET", "/api/queue", {}],
    ["POST", "/api/paused", { paused: false }],
    ["POST", "/api/max", { max: 2 }],
    ["POST", "/api/queue", { keys: ["A11-25"], model: "opus", effort: "high" }],
  ];
  for (const [method, path, body] of answers) {
    const [, answer] = await served.api(method, path, { body }) as [number, QueueView];
    assert.equal(answer.held?.name, "disk", `${method} ${path}`);
  }
});

test("/api/settings reads the host file fresh on each request: a refused key shows its message, and an edit shows on the next read", async () => {
  const directory = temporaryDirectory("ticket-server-settings-");
  const hostPath = join(directory, "host.json");
  const host = (tickets: Record<string, unknown>) => JSON.stringify({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: directory, tickets });
  writeFileSync(hostPath, host({ drafts: "yes", max: 2 }));
  const served = board({ port: 4747, ticketSettings: {}, extra: { hostPath } });
  const [status, view] = await served.api("GET", "/api/settings", { body: {} }) as [number, View];
  assert.equal(status, 200);
  assert.equal(view.refusals.length, 1, "one refusal: the tickets block");
  assert.match(view.refusals[0].message, /`tickets\.drafts`/, "the refusal names the field");
  assert.equal(view.groups.flatMap((group) => group.rows).some((candidate) => candidate.key === "tickets.max"), false, "the refused block draws none of its keys");
  assert.ok(view.notes.some((note) => /declares no project/.test(note)), "a board-only machine says it declares no project");
  writeFileSync(hostPath, host({ drafts: false, max: 2 }));
  const [, again] = await served.api("GET", "/api/settings", { body: {} }) as [number, View];
  assert.deepEqual(again.refusals, [], "the edit is read at once, with no restart");
  const drafts = again.groups.flatMap((group) => group.rows).find((candidate) => candidate.key === "tickets.drafts");
  assert.deepEqual([drafts?.state, drafts?.value], ["disabled", "false"]);
});

test("/api/settings says a host file that cannot be read by its path, and is refused for a POST", async () => {
  const directory = temporaryDirectory("ticket-server-settings-missing-");
  const hostPath = join(directory, "absent.json");
  const served = board({ port: 4747, ticketSettings: {}, extra: { hostPath } });
  const [status, view] = await served.api("GET", "/api/settings", { body: {} }) as [number, View];
  assert.equal(status, 200);
  assert.deepEqual(view.refusals.map((r) => r.message), [`ticket mode: \`ATOMAUT_HOST\` names ${hostPath}, which cannot be read`]);
  const [posted] = await served.api("POST", "/api/settings", { body: { drafts: false } });
  assert.equal(posted, 404, "the settings page is read-only: no route takes a POST");
});

test("A11-132: the Settings edit routes preview, save and restore one file through the readers: a refused value is the reader's message, and a file is named by its kind only", async () => {
  const directory = temporaryDirectory("ticket-server-edit-");
  const hostPath = join(directory, "host.json");
  writeFileSync(hostPath, JSON.stringify({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: directory, tickets: { drafts: true, max: 2 } }, null, 2));
  const before = readFileSync(hostPath, "utf8");
  const served = board({ port: 4747, ticketSettings: {}, extra: { hostPath } });
  await assert.rejects(served.api("POST", "/api/settings/preview", { body: { file: "host.json", changes: [{ key: "tickets.port", value: "x" }] } }), /tickets\.port/);
  await assert.rejects(served.api("POST", "/api/settings/preview", { body: { file: join(directory, "elsewhere.json"), changes: [] } }), /file must be host\.json or project\.json/);
  assert.equal(readFileSync(hostPath, "utf8"), before, "a refused preview writes nothing");
  const [, preview] = await served.api("POST", "/api/settings/preview", { body: { file: "host.json", changes: [{ key: "tickets.drafts", value: false }] } }) as [number, SettingsPreview];
  assert.deepEqual(preview.changes.map(({ old, new: now }) => [old, now]), [["true", "false"]]);
  await assert.rejects(served.api("POST", "/api/settings/save", { body: { file: "host.json", changes: [{ key: "tickets.drafts", value: false }], base: preview.base } }), /second confirmation/);
  const [saved] = await served.api("POST", "/api/settings/save", { body: { file: "host.json", changes: [{ key: "tickets.drafts", value: false }], base: preview.base, confirmed: ["tickets.drafts"] } }) as [number, unknown];
  assert.equal(saved, 200);
  assert.match(readFileSync(hostPath, "utf8"), /"drafts": false/);
  const [restored] = await served.api("POST", "/api/settings/restore", { body: { file: "host.json" } }) as [number, unknown];
  assert.equal(restored, 200);
  assert.equal(readFileSync(hostPath, "utf8"), before, "the restore puts the file back");
  const [posted] = await served.api("POST", "/api/settings", { body: { drafts: false } });
  assert.equal(posted, 404, "the read-only route takes no POST, and the edits have their own paths");
});

test("/api/settings reads the project of the host file the suite runs against, through the real project reader, and draws its keys", { skip: process.env.ATOMAUT_HOST ? false : "needs ATOMAUT_HOST, as the suite sets it" }, async () => {
  const served = board({ port: 4747, ticketSettings: {}, extra: { hostPath: present(process.env.ATOMAUT_HOST, "the ATOMAUT_HOST environment variable") } });
  const [status, view] = await served.api("GET", "/api/settings", { body: {} }) as [number, View];
  assert.equal(status, 200);
  assert.equal(view.notes.some((note) => /declares no project/.test(note)), false, "a machine with a project declared is not a board-only one");
  assert.ok(view.groups.flatMap((group) => group.rows).some((candidate) => candidate.file === "project.json"), "the project's keys are drawn from its file");
});
