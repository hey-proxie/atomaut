/** HEY-631: the board reads plan files off its thread, so a download must never show a reader a file half written. */
import assert from "node:assert/strict";
import { linkSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../../src/lib/temporary-fixture.ts";
import type { Ticket } from "../../../src/plugins/contracts/tracker-records.types.ts";
import { once } from "../calls/call-send.ts";
import type { Client } from "../index.types.ts";
import { downloadTicket } from "./uploads.ts";

const LINK = "https://uploads.linear.app/a/plan.md";

const request = async (url: string): Promise<Response> => (url === LINK ? new Response("new plan") : Response.json({ data: { issues: { nodes: [] } } }));

const client = { key: "k", endpoint: "https://api.linear.app/graphql", request, outside: once, calls: { record: () => ({}) }, log: () => {} } as unknown as Client;

test("HEY-631: a download replaces the file whole, and never writes into the one a reader may hold", async () => {
  const folder = temporaryDirectory("uploads-");
  const paths = join(folder, "paths");
  mkdirSync(paths);
  const held = join(folder, "held");
  writeFileSync(join(paths, "attachment-1.md"), "old plan");
  linkSync(join(paths, "attachment-1.md"), held);
  const [path] = await downloadTicket(client, { key: "A-1", description: LINK } as Ticket, paths);
  assert.equal(readFileSync(path, "utf8"), "new plan");
  assert.equal(readFileSync(held, "utf8"), "old plan");
  assert.deepEqual(readdirSync(folder).toSorted((left, right) => left.localeCompare(right)), ["held", "paths"]);
});
