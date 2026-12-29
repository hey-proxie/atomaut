import assert from "node:assert/strict";
import { test } from "node:test";

import { isTicketArchived, postUnlessArchived } from "./archived.ts";

const archived = () => Object.assign(new Error("Linear answered 200: issue archived"), { ticketArchived: true });

test("HEY-555: a comment refused as archived is said once as info and returns, and any other refusal is thrown", async () => {
  const lines: string[] = [];
  const say = (line: string): void => void lines.push(line);
  await postUnlessArchived("HEY-1", () => Promise.reject(archived()), say);
  assert.deepEqual(lines, ["HEY-1: the ticket is archived and takes no comment, so none was posted level=info"]);
  await assert.rejects(postUnlessArchived("HEY-1", () => Promise.reject(new Error("Linear answered 200: issue archived")), say), /issue archived/);
  await postUnlessArchived("HEY-1", async () => {}, say);
  assert.equal(lines.length, 1);
  assert.deepEqual([isTicketArchived(archived()), isTicketArchived({ ticketArchived: true })], [true, false]);
});
