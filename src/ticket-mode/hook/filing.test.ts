/**
 * A new-ticket run's filing: the reads it may make, the tools it may create and attach with, the record of its creations, and the mark that grants them.
 */

// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the hook decides on text; nothing here starts a process, so nothing reaches gh, git or the network
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { main, toolVerdict, writerGrants } from "../hook.ts";
import { CREATED_FILE } from "../run-filing/writer.ts";
import { bash, FAKE_READS } from "./tool-call-fixture.ts";
import type { GrantedRun } from "./filing.types.ts";

test("A11-94: a new-ticket run may read the tracker through the allowed connectors, and may create nothing, whatever its connectors allow", () => {
  const writer = (tool: string) => toolVerdict(tool, {}, { writer: true, connectors: [FAKE_READS[0], /^mcp__fake__create_ticket$/] }).code;
  assert.equal(writer("mcp__fake__get_ticket"), 0, "POSITIVE CONTROL: a read the connectors allow");
  assert.equal(writer("mcp__fake__list_tickets"), 0);
  assert.equal(writer("mcp__fake__create_ticket"), 2, "a create the connectors name is still refused: the name is a read");
  assert.equal(writer("mcp__fake__save_comment"), 2);
  assert.equal(writer("mcp__plugin_slack_slack__slack_send_message"), 2, "a connector the machine does not allow");
  assert.equal(toolVerdict("mcp__fake__get_ticket", {}, { connectors: FAKE_READS }).code, 0, "a worker keeps its reads as before");
});

test("A11-94: the new-ticket mark is the board's to write, and a new-ticket run reads its own mark through the hook", () => {
  const directory = temporaryDirectory("ticket-hook-writer-");
  const call = (tool_name: string, tool_input: Record<string, unknown> = {}) => main(JSON.stringify({ tool_name, tool_input }), ["pre-tool-use", directory]).code;
  writeFileSync(join(directory, "connectors.json"), `${JSON.stringify(FAKE_READS.map((pattern) => pattern.source))}\n`);
  assert.equal(call("mcp__fake__create_ticket"), 2, "no mark: a worker's connectors are as before, and this one is not named");
  assert.equal(call("mcp__fake__get_ticket"), 0, "no mark: a worker reads as before");
  writeFileSync(join(directory, "writer-run"), "{}\n");
  assert.equal(call("mcp__fake__get_ticket"), 0);
  assert.equal(call("mcp__fake__create_ticket"), 2);
  assert.equal(call("Write", { file_path: join(directory, "writer-run") }), 2, "a worker may not write the mark");
  assert.equal(bash(`echo '{}' > ${directory}/writer-run`), 2);
});

const CREATE = "mcp__fake__create_ticket";
const UPLOAD = "mcp__fake__prepare_upload";
const ATTACH = "mcp__fake__attach_upload";

function assertFilingToolRefused(tool: string): void {
  const verdict = toolVerdict(tool, {}, { connectors: [/^mcp__fake__/] });
  assert.equal(verdict.code, 2, tool);
  assert.match(verdict.say[0], /workers file no tickets.*use New ticket on the board/, tool);
}

test("A11-135: a build worker is refused every filing tool by name, and the refusal names New ticket, even where its connectors allow the whole server", () => {
  for (const tool of [CREATE, UPLOAD, ATTACH, "mcp__fake__attach_file"]) {
    assertFilingToolRefused(tool);
  }
  assert.equal(toolVerdict("mcp__fake__save_comment", {}, { connectors: [/^mcp__fake__/] }).code, 0, "a comment is still a worker's to write");
});

const GRANTED: GrantedRun = { writer: true, grants: [CREATE, UPLOAD, ATTACH], created: ["A11-140"] };

test("A11-135: a new-ticket run may create a ticket with no id and no blocks, and attach a plan only to a ticket it created", () => {
  const verdict = (tool: string, input: Record<string, unknown>, over: Partial<typeof GRANTED> = {}) => toolVerdict(tool, input, { ...GRANTED, ...over }).code;
  assert.equal(verdict(CREATE, { title: "x", team: "A11", parentId: "A11-12", relatedTo: ["A11-9"], blockedBy: ["A11-8"] }), 0, "POSITIVE CONTROL: a creation with its relations to the new ticket");
  assert.equal(verdict(UPLOAD, { ticket: "A11-140", filename: "0001-plan-x.md" }), 0);
  assert.equal(verdict(ATTACH, { ticket: "A11-140", assetUrl: "https://files.example.invalid/x", title: "A11-140-0001-plan-x.md" }), 0);
  assert.match(toolVerdict(CREATE, { id: "A11-9", title: "x" }, GRANTED).say[0], /updates an existing ticket/, "an id is an update");
  assert.equal(verdict(CREATE, { id: "7d1c5e2a-0000-4000-8000-000000000001", title: "x" }), 2, "a UUID id is an update too");
  assert.match(toolVerdict(CREATE, { title: "x", blocks: ["A11-3"] }, GRANTED).say[0], /writes a relation on another ticket/);
  assert.equal(verdict(UPLOAD, { ticket: "A11-3", filename: "x.md" }), 2, "an attachment to a ticket this run did not create");
  assert.equal(verdict(CREATE, { title: "x" }, { created: Array.from({ length: 24 }, (_, i) => `A11-${i + 1}`) }), 0, "the twenty-fifth creation is allowed");
  assert.equal(verdict(CREATE, { title: "x" }, { created: Array.from({ length: 25 }, (_, i) => `A11-${i + 1}`) }), 2, "a twenty-sixth creation");
  assert.equal(verdict(CREATE, { title: "x" }, { created: null }), 2, "a record that cannot be read refuses a creation");
  assert.equal(verdict(UPLOAD, { ticket: "A11-140" }, { created: null }), 2, "and an attachment");
  assert.equal(toolVerdict("mcp__fake__save_comment", {}, GRANTED).code, 2, "every other write stays refused");
  assert.equal(toolVerdict("mcp__fake__delete_ticket", { id: "x" }, GRANTED).code, 2);
  assert.equal(verdict("mcp__fake__attach_file", { ticket: "A11-140" }), 2, "the plain attachment creator is not granted");
  assert.equal(verdict("mcp__fake__create_ticket", { title: "x" }, { grants: [UPLOAD] }), 2, "a tool the mark does not grant");
});

test("A11-135: the mark grants only the filing tools it names that the hook knows", () => {
  const directory = temporaryDirectory("ticket-hook-grant-");
  writeFileSync(join(directory, "writer-run"), JSON.stringify({ mode: "quick", tools: [CREATE, "mcp__fake__delete_ticket", ATTACH] }));
  assert.deepEqual(writerGrants(directory), [CREATE, ATTACH]);
  assert.deepEqual(writerGrants(temporaryDirectory("ticket-hook-grant-none-")), [], "no mark, no grant");
  assert.deepEqual(writerGrants(directory, () => "{not json"), [], "a mark it cannot read grants nothing");
});

test("A11-135: each creation is recorded as its result returns, by the hook alone, and a result with no key is refused out loud", () => {
  const directory = temporaryDirectory("ticket-hook-record-");
  writeFileSync(join(directory, "writer-run"), JSON.stringify({ mode: "quick", tools: [CREATE] }));
  const found = [{ type: "text", text: JSON.stringify({ ticket: { key: "A11-140", title: "x" } }) }];
  assert.equal(main(JSON.stringify({ tool_name: CREATE, tool_response: found }), ["post-tool-use", directory]).code, 0);
  assert.equal(main(JSON.stringify({ tool_name: CREATE, tool_response: { key: "A11-141" } }), ["post-tool-use", directory]).code, 0);
  assert.equal(readFileSync(join(directory, CREATED_FILE), "utf8"), '{"identifier":"A11-140"}\n{"identifier":"A11-141"}\n');
  const unkeyed = main(JSON.stringify({ tool_name: CREATE, tool_response: "Created the issue." }), ["post-tool-use", directory]);
  assert.equal(unkeyed.code, 2);
  assert.match(unkeyed.say[0], /not in the result, so it is not recorded/);
  assert.equal(main(JSON.stringify({ tool_name: "Bash", tool_response: "" }), ["post-tool-use", directory]).code, 0, "another call is not a creation");
  const worker = temporaryDirectory("ticket-hook-record-worker-");
  assert.equal(main(JSON.stringify({ tool_name: CREATE, tool_response: found }), ["post-tool-use", worker]).code, 0);
  assert.equal(existsSync(join(worker, CREATED_FILE)), false, "a run that is not a new-ticket run records nothing");
});

test("A11-135: the record counts a run's creations, fails closed when it cannot be read, and is the board's own file", () => {
  const directory = temporaryDirectory("ticket-hook-count-");
  writeFileSync(join(directory, "writer-run"), JSON.stringify({ mode: "quick", tools: [CREATE, UPLOAD, ATTACH] }));
  writeFileSync(join(directory, CREATED_FILE), `${Array.from({ length: 25 }, (_, i) => `{"identifier":"A11-${i + 1}"}`).join("\n")}\n`);
  const pre = (tool_name: string, tool_input: Record<string, unknown>) => main(JSON.stringify({ tool_name, tool_input }), ["pre-tool-use", directory]).code;
  assert.equal(pre(CREATE, { title: "x" }), 2, "the twenty-sixth creation");
  assert.equal(pre(UPLOAD, { ticket: "A11-25", filename: "x.md" }), 0, "an attachment to the twenty-fifth");
  assert.equal(pre(UPLOAD, { ticket: "A11-26", filename: "x.md" }), 2, "an attachment to a ticket past the record");
  assert.equal(pre("Write", { file_path: join(directory, CREATED_FILE) }), 2, "a worker may not write the record");
  assert.equal(pre("Bash", { command: `echo '{}' >> ${directory}/${CREATED_FILE}` }), 2, "nor append to it");
  writeFileSync(join(directory, CREATED_FILE), "garbage\n");
  assert.equal(pre(UPLOAD, { ticket: "A11-10", filename: "x.md" }), 2, "a record that cannot be read refuses the attachment");
});
