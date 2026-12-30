import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { CREATED_FILE, createdKeyOf, createdKeysOf, createdTicketOf, readCreatedKeys } from "./created-tickets.ts";

/** How a tracker's creation names the ticket it made: under `issue` when it wraps it, as `identifier` or else `id` (the shape a tracker plugin declares in its manifest). */
const SHAPE = { wrapper: "issue", fields: ["identifier", "id"] };
const keyOf = (response: unknown): string | null => createdKeyOf(response, SHAPE);

test("A11-135: a creation's key is read from the result the tracker's tool returned, in any of its shapes", () => {
  assert.equal(keyOf({ identifier: "A11-140", title: "x" }), "A11-140");
  assert.equal(keyOf({ id: "A11-135", title: "x", url: "https://linear.app/x" }), "A11-135");
  assert.equal(keyOf([{ type: "text", text: JSON.stringify({ issue: { identifier: "A11-141" } }) }]), "A11-141");
  assert.equal(keyOf({ content: [{ type: "text", text: JSON.stringify({ id: "A11-142" }) }] }), "A11-142");
  assert.equal(keyOf(JSON.stringify({ identifier: "A11-143" })), "A11-143");
  assert.equal(createdKeyOf({ issue: { identifier: "A11-144" } }, { wrapper: null, fields: ["key"] }), null, "a shape with no wrapper reads the answer itself, and only the fields it names");
  assert.equal(createdKeyOf({ ticket: { key: "A11-145" } }, { wrapper: "ticket", fields: ["key"] }), "A11-145", "another tracker's shape is its manifest's");
});

test("A11-135: a result that names no ticket key gives none, so the hook refuses to record it", () => {
  assert.equal(keyOf({ content: [{ type: "text", text: "Created the issue." }] }), null);
  assert.equal(keyOf({ id: "7d1c5e2a-0000-4000-8000-000000000001" }), null);
  assert.equal(keyOf(undefined), null);
});

test("A11-135: the record reads one key per line, and a line that is not a key makes the whole record unreadable", () => {
  assert.deepEqual(createdKeysOf('{"identifier":"A11-140"}\n{"identifier":"A11-141"}\n'), ["A11-140", "A11-141"]);
  assert.deepEqual(createdKeysOf(""), []);
  assert.equal(createdKeysOf('{"identifier":"A11-140"}\nnot json\n'), null);
  assert.equal(createdKeysOf('{"identifier":"x"}\n'), null);
});

test("A11-135: the record is read from the run's folder: none when there is none, and null when it cannot be read", () => {
  const directory = temporaryDirectory("writer-record");
  assert.deepEqual(readCreatedKeys(directory), [], "no record yet: nothing was created");
  writeFileSync(join(directory, CREATED_FILE), '{"identifier":"A11-150"}\n');
  assert.deepEqual(readCreatedKeys(directory), ["A11-150"]);
  assert.equal(readCreatedKeys(directory, () => { throw new Error("EACCES"); }), null, "a record that cannot be read is not trusted");
});

test("HEY-285: an answer of another shape is read for its shallowest ticket, never a parent or one of two", () => {
  const id = "7d1c5e2a-0000-4000-8000-000000000001";
  const shape = { wrapper: "issue", fields: ["identifier", "id"] };
  assert.deepEqual(createdTicketOf({ data: { created: { identifier: "A11-150", id } } }, shape), { identifier: "A11-150", id });
  assert.deepEqual(createdTicketOf({ identifier: "A11-151", id: "A11-151" }, shape), { identifier: "A11-151" }, "a key is no UUID");
  assert.equal(createdTicketOf({ id, parent: { identifier: "A11-1" } }, shape), null);
  assert.equal(createdTicketOf({ parent: { identifier: "A11-1" } }, shape), null);
  assert.equal(createdTicketOf({ id, blockedBy: [{ identifier: "A11-3" }] }, shape), null, "what an entity holds is another ticket");
  assert.equal(createdTicketOf({ error: "duplicate", existing: { identifier: "A11-7" } }, shape), null, "an error made nothing");
  assert.equal(createdTicketOf({ issues: [{ identifier: "A11-2" }, { identifier: "A11-3" }] }, shape), null);
});
