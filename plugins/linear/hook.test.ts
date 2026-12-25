// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the hook decides on text; no process runs and nothing reaches Linear
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../src/lib/temporary-fixture.ts";
import { main, toolVerdict, writerGrants } from "../../src/ticket-mode/hook.ts";
import { CREATED_FILE } from "../../src/ticket-mode/run-filing/writer.ts";
import type { WriterMark } from "./hook.test.types.ts";

const bash = (command: string) => toolVerdict("Bash", { command }).code;
const LINEAR_READS = [/^mcp__claude_ai_Linear__(get|list|search|extract)_/];

test("A11-94: a new-ticket run may read the tracker through the allowed connectors, and may create nothing, whatever its connectors allow", () => {
  const writer = (tool: string) => toolVerdict(tool, {}, { writer: true, connectors: [LINEAR_READS[0], /^mcp__claude_ai_Linear__save_issue$/] }).code;
  assert.equal(writer("mcp__claude_ai_Linear__get_issue"), 0, "POSITIVE CONTROL: a read the connectors allow");
  assert.equal(writer("mcp__claude_ai_Linear__list_issues"), 0);
  assert.equal(writer("mcp__claude_ai_Linear__save_issue"), 2, "a create the connectors name is still refused: the name is a read");
  assert.equal(writer("mcp__claude_ai_Linear__save_comment"), 2);
  assert.equal(writer("mcp__plugin_slack_slack__slack_send_message"), 2, "a connector the machine does not allow");
  assert.equal(toolVerdict("mcp__claude_ai_Linear__get_issue", {}, { connectors: LINEAR_READS }).code, 0, "a worker keeps its reads as before");
});

test("A11-94: the new-ticket mark is the board's to write, and a new-ticket run reads its own mark through the hook", () => {
  const directory = temporaryDirectory("ticket-hook-writer-");
  const call = (tool_name: string, tool_input: Record<string, unknown> = {}) => main(JSON.stringify({ tool_name, tool_input }), ["pre-tool-use", directory]).code;
  writeFileSync(join(directory, "connectors.json"), `${JSON.stringify(LINEAR_READS.map((pattern) => pattern.source))}\n`);
  assert.equal(call("mcp__claude_ai_Linear__save_issue"), 2, "no mark: a worker's connectors are as before, and this one is not named");
  assert.equal(call("mcp__claude_ai_Linear__get_issue"), 0, "no mark: a worker reads as before");
  writeFileSync(join(directory, "writer-run"), "{}\n");
  assert.equal(call("mcp__claude_ai_Linear__get_issue"), 0);
  assert.equal(call("mcp__claude_ai_Linear__save_issue"), 2);
  assert.equal(call("Write", { file_path: join(directory, "writer-run") }), 2, "a worker may not write the mark");
  assert.equal(bash(`echo '{}' > ${directory}/writer-run`), 2);
});

const CREATE = "mcp__linear__save_issue";
const UPLOAD = "mcp__linear__prepare_attachment_upload";
const ATTACH = "mcp__linear__create_attachment_from_upload";

test("A11-135: a build worker is refused every filing tool by name, and the refusal names New ticket, even where its connectors allow the whole server", () => {
  for (const tool of [CREATE, UPLOAD, ATTACH, "mcp__linear__create_attachment", "mcp__claude_ai_Linear__save_issue", "mcp__claude_ai_Linear__create_attachment_from_upload"]) assertFilingRefused(tool);
  assert.equal(toolVerdict("mcp__linear__save_comment", {}, { connectors: [/^mcp__linear__/] }).code, 0, "a comment is still a worker's to write");
});

/** Checks that a build worker's call of `tool` is refused, and told to use New ticket. */
function assertFilingRefused(tool: string): void {
  const verdict = toolVerdict(tool, {}, { connectors: [/^mcp__linear__/, /^mcp__claude_ai_Linear__/] });
  assert.equal(verdict.code, 2, tool);
  assert.match(verdict.say[0], /workers file no tickets.*use New ticket on the board/, tool);
}

const GRANTED: WriterMark = { writer: true, grants: [CREATE, UPLOAD, ATTACH], created: ["A11-140"] };

test("A11-135: a new-ticket run may create a ticket with no id and no blocks, and attach a plan only to a ticket it created", () => {
  const verdict = (tool: string, input: Record<string, unknown>, over: Partial<typeof GRANTED> = {}) => toolVerdict(tool, input, { ...GRANTED, ...over }).code;
  assert.equal(verdict(CREATE, { title: "x", team: "A11", parentId: "A11-12", relatedTo: ["A11-9"], blockedBy: ["A11-8"] }), 0, "POSITIVE CONTROL: a creation with its relations to the new ticket");
  assert.equal(verdict(UPLOAD, { issue: "A11-140", filename: "0001-plan-x.md" }), 0);
  assert.equal(verdict(ATTACH, { issue: "A11-140", assetUrl: "https://uploads.linear.app/x", title: "A11-140-0001-plan-x.md" }), 0);
  assert.match(toolVerdict(CREATE, { id: "A11-9", title: "x" }, GRANTED).say[0], /updates an existing ticket/, "an id is an update");
  assert.equal(verdict(CREATE, { id: "7d1c5e2a-0000-4000-8000-000000000001", title: "x" }), 2, "a UUID id is an update too");
  assert.match(toolVerdict(CREATE, { title: "x", blocks: ["A11-3"] }, GRANTED).say[0], /writes a relation on another ticket/);
  assert.equal(verdict(UPLOAD, { issue: "A11-3", filename: "x.md" }), 2, "an attachment to a ticket this run did not create");
  assert.equal(verdict(CREATE, { title: "x" }, { created: Array.from({ length: 24 }, (_, i) => `A11-${i + 1}`) }), 0, "the twenty-fifth creation is allowed");
  assert.equal(verdict(CREATE, { title: "x" }, { created: Array.from({ length: 25 }, (_, i) => `A11-${i + 1}`) }), 2, "a twenty-sixth creation");
  assert.equal(verdict(CREATE, { title: "x" }, { created: null }), 2, "a record that cannot be read refuses a creation");
  assert.equal(verdict(UPLOAD, { issue: "A11-140" }, { created: null }), 2, "and an attachment");
  assert.equal(toolVerdict("mcp__linear__save_comment", {}, GRANTED).code, 2, "every other write stays refused");
  assert.equal(toolVerdict("mcp__linear__delete_attachment", { id: "x" }, GRANTED).code, 2);
  assert.equal(verdict("mcp__linear__create_attachment", { issue: "A11-140" }), 2, "the plain attachment creator is not granted");
  assert.equal(verdict("mcp__claude_ai_Linear__save_issue", { title: "x" }), 2, "the person's connector is not granted");
});

test("A11-135: the mark grants only the filing tools it names that the hook knows", () => {
  const directory = temporaryDirectory("ticket-hook-grant-");
  writeFileSync(join(directory, "writer-run"), JSON.stringify({ mode: "quick", tools: [CREATE, "mcp__linear__delete_issue", ATTACH] }));
  assert.deepEqual(writerGrants(directory), [CREATE, ATTACH]);
  assert.deepEqual(writerGrants(temporaryDirectory("ticket-hook-grant-none-")), [], "no mark, no grant");
  assert.deepEqual(writerGrants(directory, () => "{not json"), [], "a mark it cannot read grants nothing");
});

test("A11-135: each creation is recorded as its result returns, by the hook alone, and a result with no key is refused out loud", () => {
  const directory = temporaryDirectory("ticket-hook-record-");
  writeFileSync(join(directory, "writer-run"), JSON.stringify({ mode: "quick", tools: [CREATE] }));
  const found = [{ type: "text", text: JSON.stringify({ id: "A11-140", title: "x" }) }];
  assert.equal(main(JSON.stringify({ tool_name: CREATE, tool_response: found }), ["post-tool-use", directory]).code, 0);
  assert.equal(main(JSON.stringify({ tool_name: CREATE, tool_response: { identifier: "A11-141" } }), ["post-tool-use", directory]).code, 0);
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
  assert.equal(pre(UPLOAD, { issue: "A11-25", filename: "x.md" }), 0, "an attachment to the twenty-fifth");
  assert.equal(pre(UPLOAD, { issue: "A11-26", filename: "x.md" }), 2, "an attachment to a ticket past the record");
  assert.equal(pre("Write", { file_path: join(directory, CREATED_FILE) }), 2, "a worker may not write the record");
  assert.equal(pre("Bash", { command: `echo '{}' >> ${directory}/${CREATED_FILE}` }), 2, "nor append to it");
  writeFileSync(join(directory, CREATED_FILE), "garbage\n");
  assert.equal(pre(UPLOAD, { issue: "A11-10", filename: "x.md" }), 2, "a record that cannot be read refuses the attachment");
});

/** HEY-285: Linear's MCP server renamed its tools. A renamed tool is judged as the name it stands for, so the cases above hold for it, and a name the table does not list stays refused. */
const NEW_CREATE = "mcp__linear__CreateIssue";
const NEW_ATTACH = "mcp__linear__CreateAttachmentFromUpload";
const UUID = "7d1c5e2a-0000-4000-8000-000000000001";
/** The patterns a host file holds for Linear, as the manifest declares them: none names a new tool. */
const HOST_LINEAR = [/^mcp__linear__(get|list|search|extract)_/, /^mcp__linear__save_comment$/];
const writerRun = { writer: true, connectors: HOST_LINEAR, grants: [CREATE, UPLOAD, ATTACH], created: ["A11-140"], createdIds: [UUID] };

/** The verdict of a creation by a new-ticket run, with `input` and the run `over` changes. */
const create = (input: Record<string, unknown>, over: Partial<typeof writerRun> = {}) => toolVerdict(NEW_CREATE, { title: "x", ...input }, { ...writerRun, ...over });
const UNKNOWN = ["mcp__linear__UpdateIssue", "mcp__linear__BulkUpdateIssue", "mcp__linear__DeleteIssue", "mcp__linear__CreateFile", "mcp__linear__MergePullRequest", "mcp__linear__RetrieveEverything", "mcp__claude_ai_Linear__RetrieveEntities"];

test("HEY-285: the renamed reads are allowed by the host's old patterns, to a build worker and to a verifier run, which has no filing tool", () => {
  for (const tool of ["mcp__linear__RetrieveEntities", "mcp__linear__SearchEntities", "mcp__linear__ListIssueLabels", "mcp__linear__ListTeams", "mcp__linear__QueryIssueActivity"]) assertReadAllowed(tool);
  assert.equal(toolVerdict(NEW_CREATE, { title: "x" }, { writer: true, connectors: [/^mcp__linear__/] }).code, 2, "a verifier run files nothing");
});

/** Checks that `tool` is a build worker's and a verifier run's to call under the host's patterns, and nobody's without them. */
function assertReadAllowed(tool: string): void {
  assert.equal(toolVerdict(tool, {}, { connectors: HOST_LINEAR }).code, 0, tool);
  assert.equal(toolVerdict(tool, {}, { writer: true, connectors: HOST_LINEAR }).code, 0, tool);
  assert.equal(toolVerdict(tool, {}, { connectors: [] }).code, 2, `${tool}: a host with no Linear pattern grants nothing`);
}

test("HEY-285: a tool the board does not know stays refused to a writer, a verifier and a build worker", () => {
  for (const run of [writerRun, { writer: true, connectors: HOST_LINEAR }, { connectors: HOST_LINEAR }]) {
    for (const tool of UNKNOWN) assert.equal(toolVerdict(tool, {}, run).code, 2, tool);
  }
});

test("HEY-285: PostComment is a worker's only on an issue or in a comment thread", () => {
  const comment = (input: Record<string, unknown>) => toolVerdict("mcp__linear__PostComment", input, { connectors: HOST_LINEAR });
  assert.equal(comment({ target: { type: "Issue", id: UUID } }).code, 0);
  assert.equal(comment({ target: { type: "Comment", id: UUID } }).code, 0);
  for (const type of ["PullRequest", "Project", "Document"]) assert.equal(comment({ target: { type, id: UUID } }).code, 2, type);
  assert.match(comment({}).say[0], /PostComment may be called only with `target\.type` Issue or Comment/);
  assert.equal(toolVerdict("mcp__linear__PostComment", { target: { type: "Issue" } }, writerRun).code, 2, "a new-ticket run writes no comment");
});

test("HEY-285: a new-ticket run creates with CreateIssue, up to the cap, and writes on no other ticket", () => {
  assert.equal(create({ relationships: [{ isBlockedBy: UUID }, { isRelatedTo: UUID }] }).code, 0);
  for (const relation of ["isBlocking", "isDuplicateOf", "isDuplicatedBy", "unrelatedTo"]) assertRelationRefused(create({ relationships: [{ isRelatedTo: UUID }, { [relation]: UUID }] }), relation);
  for (const input of ["customerRequest", "sharedWith", "id"]) assert.equal(create({ [input]: {} }).code, 2, input);
  assert.equal(create({}, { created: Array.from({ length: 25 }, (_, i) => `A11-${i + 1}`) }).code, 2);
  for (const tool of [NEW_CREATE, NEW_ATTACH, "mcp__linear__PrepareFileUpload", "mcp__claude_ai_Linear__CreateIssue"]) assertFilingRefused(tool);
});

/** Checks that `verdict` refuses a creation for writing `relation` on another ticket. */
function assertRelationRefused(verdict: ReturnType<typeof toolVerdict>, relation: string): void {
  assert.equal(verdict.code, 2, relation);
  assert.match(verdict.say[0], new RegExp(String.raw`${NEW_CREATE} is called with relationships\.${relation}`), relation);
}

test("HEY-285: the renamed attach tools name a ticket this run created by its UUID", () => {
  for (const tool of ["mcp__linear__PrepareFileUpload", NEW_ATTACH]) assertAttachesToCreatedOnly(tool);
});

/** Checks that `tool` attaches to the run's created UUID and to no other ticket. */
function assertAttachesToCreatedOnly(tool: string): void {
  assert.equal(toolVerdict(tool, { issue: { id: UUID } }, writerRun).code, 0, tool);
  assert.equal(toolVerdict(tool, { issue: { id: "7d1c5e2a-0000-4000-8000-000000000002" } }, writerRun).code, 2, tool);
  assert.equal(toolVerdict(tool, {}, writerRun).code, 2, `${tool}: no ticket named`);
}

/** A new-ticket run's folder, its mark and connectors written, and the hook's two events on it. */
function writerFolder() {
  const directory = temporaryDirectory("ticket-hook-renamed-");
  writeFileSync(join(directory, "writer-run"), JSON.stringify({ mode: "quick", tools: [CREATE, UPLOAD, ATTACH] }));
  writeFileSync(join(directory, "connectors.json"), JSON.stringify(HOST_LINEAR.map((pattern) => pattern.source)));
  const call = (event: string, payload: Record<string, unknown>) => main(JSON.stringify(payload), [event, directory]);
  return { directory,
    before: (tool_name: string, tool_input: Record<string, unknown>) => call("pre-tool-use", { tool_name, tool_input }),
    after: (answer: unknown) => call("post-tool-use", { tool_name: NEW_CREATE, tool_response: [{ type: "text", text: JSON.stringify(answer) }] }) };
}

test("HEY-285: a CreateIssue answer is recorded with its UUID, and the plan attaches under it", () => {
  const run = writerFolder();
  assert.equal(run.after({ result: { id: UUID, identifier: "A11-141", parent: { identifier: "A11-1" } } }).code, 0);
  assert.equal(readFileSync(join(run.directory, CREATED_FILE), "utf8"), `{"identifier":"A11-141","id":"${UUID}"}\n`);
  assert.equal(run.before(NEW_ATTACH, { issue: { id: UUID } }).code, 0);
  assert.equal(run.before(NEW_CREATE, { title: "x" }).code, 0, "the record still reads");
});

test("HEY-285: a creation whose key cannot be read stops every further creation", () => {
  const run = writerFolder();
  const verdict = run.after({ parent: { identifier: "A11-1" }, note: "y".repeat(400) });
  assert.equal(verdict.code, 2);
  assert.match(verdict.say[0], /do not create it again\. The result begins: .*parent/);
  assert.ok(verdict.say[0].length < 600, "only the answer's start is quoted");
  assert.equal(run.before(NEW_CREATE, { title: "x" }).code, 2);
  assert.equal(run.before(CREATE, { title: "x" }).code, 2, "under either name");
});

test("HEY-285: a new-ticket run whose tickets the board files is granted nothing, so every filing tool is refused", () => {
  for (const tool of [CREATE, UPLOAD, ATTACH, NEW_CREATE, NEW_ATTACH, "mcp__linear__PrepareFileUpload"]) {
    assert.equal(toolVerdict(tool, { title: "x", issue: "A11-140" }, { ...writerRun, grants: [] }).code, 2, tool);
  }
  assert.equal(toolVerdict("mcp__linear__RetrieveEntities", {}, { ...writerRun, grants: [] }).code, 0, "it still reads");
});
