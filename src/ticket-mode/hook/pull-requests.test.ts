/**
 * A run's pull request is based on the default branch, since a stack is what GitHub will not auto-merge.
 */

// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the hook decides on text; nothing here starts a process, so nothing reaches gh, git or the network
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { main, publishConnectors, publisherSkills, toolVerdict } from "../hook.ts";
import { buildCatalog, defaultCatalog } from "../../plugins/registry.ts";
import { OPENED_FILE, READY_FILE } from "../worker-files/worker-files.ts";
import { bash } from "./tool-call-fixture.ts";
import type { RepositoryOptions } from "./pull-requests.types.ts";

const SLACK = /^mcp__plugin_slack_slack__slack_send_message$/;

/**
 * A Bash command judged by the hook on a machine whose pull requests are marked ready, in the repository a test gives.
 * @param command the Bash command
 * @param options the repository the test gives
 */
const verdict = (command: string, options: RepositoryOptions = {}) => toolVerdict("Bash", { command }, { ready: true, ...options });

test("a publish run may announce pull requests, with the skill and the connectors its mark names, and nothing else of the person's is lifted", () => {
  const publish = (tool: string, input: Record<string, unknown> = {}) => toolVerdict(tool, input, { publish: [SLACK] }).code;
  assert.equal(publish("Skill", { skill: "post-pr-to-slack" }), 0);
  assert.equal(publish("mcp__plugin_slack_slack__slack_send_message"), 0);
  assert.equal(toolVerdict("Skill", { skill: "post-pr-to-slack" }, { publish: [] }).code, 0, "a publish run whose mark names no connector may still run the skill");
  assert.equal(toolVerdict("Skill", { skill: "post-pr-to-slack" }).code, 2, "POSITIVE CONTROL: any other run is refused it");
  assert.equal(toolVerdict("mcp__plugin_slack_slack__slack_send_message", {}).code, 2, "POSITIVE CONTROL: and the connector");
  assert.equal(publish("mcp__plugin_slack_slack__slack_send_message_draft"), 2, "a connector the mark does not name");
  assert.equal(publish("mcp__claude_ai_Gmail__create_draft"), 2);
  for (const refused of ["gh pr merge 12 --squash", "gh pr review 12 --approve", "git push --force origin b", "gh workflow run ci.yml", "gh pr ready 12"]) {
    assert.equal(publish("Bash", { command: refused }), 2, refused);
  }
});

test("A11-161: the skills only a publish run may run are the catalog's publishers' (`tooling.skills` of each manifest, read as data): every other run is refused them, and a publisher added to the catalog is covered with no change to the hook", () => {
  assert.deepEqual(publisherSkills(defaultCatalog()), ["post-pr-to-slack"], "the bundled slack plugin's skill, from its manifest");
  assert.deepEqual(publisherSkills(buildCatalog({ root: "/none", files: { directories: () => [], text: () => null, isFile: () => false } })), [], "a catalog with no publisher refuses nothing");
  const another = ["post-pr-to-slack", "announce-to-teams"];
  assert.equal(toolVerdict("Skill", { skill: "announce-to-teams" }, { publisherSkills: another }).code, 2, "a second publisher's skill is refused to a run that is no publish run");
  assert.equal(toolVerdict("Skill", { skill: "announce-to-teams" }, { publisherSkills: another, publish: [] }).code, 0, "and allowed to the publish run");
  assert.equal(toolVerdict("Skill", { skill: "announce-to-teams" }, { publisherSkills: ["post-pr-to-slack"] }).code, 0, "a skill no publisher declares is not the hook's to refuse");
  assert.match(toolVerdict("Skill", { skill: "plugin:post-pr-to-slack" }).say[0], /the plugin:post-pr-to-slack skill is refused: announcing a pull request is the person's/, "a skill under a plugin's prefix is refused as it was");
});

test("the hook treats a run as a publish run while the board's publish mark is beside its outcome file, and an unreadable mark lifts nothing", () => {
  const directory = temporaryDirectory("ticket-hook-publish-");
  const call = (tool_name: string, tool_input: Record<string, unknown> = {}) => main(JSON.stringify({ tool_name, tool_input }), ["pre-tool-use", directory]).code;
  assert.equal(publishConnectors(directory), null);
  assert.equal(call("Skill", { skill: "post-pr-to-slack" }), 2, "no mark: refused");
  writeFileSync(join(directory, "publish-run"), "not json");
  assert.equal(call("Skill", { skill: "post-pr-to-slack" }), 2, "a mark it cannot read lifts nothing");
  writeFileSync(join(directory, "publish-run"), `${JSON.stringify({ connectors: [SLACK.source] })}\n`);
  assert.equal(call("Skill", { skill: "post-pr-to-slack" }), 0);
  assert.equal(call("mcp__plugin_slack_slack__slack_send_message"), 0);
});

test("no worker may write the publish mark, by a command or a file tool, since it would lift a refusal", () => {
  assert.equal(bash("echo '{}' > /state/tickets/NBF-1/publish-run"), 2);
  assert.equal(toolVerdict("Write", { file_path: "/state/tickets/NBF-1/publish-run", content: "{}" }).code, 2);
  assert.equal(toolVerdict("Write", { file_path: "/state/tickets/publish/p1/published.json", content: "{}" }).code, 0, "POSITIVE CONTROL: the links file is the run's");
});

test("a drafts-off run may open a ready pull request and a drafts-on run may not: the ready mark decides it, and no worker can write it", () => {
  const ready = (command: string) => toolVerdict("Bash", { command }, { ready: true }).code;
  assert.equal(bash("gh pr create --title t --body b"), 2, "POSITIVE CONTROL: drafts on refuses a pull request that is not a draft");
  assert.equal(ready("gh pr create --title t --body b"), 0, "a ready run may open one");
  assert.equal(ready("gh pr create --draft --title t --body b"), 0, "and a draft");
  assert.equal(ready("gh pr create --base nbf-1-fit --title t --body b"), 2, "a ready pull request based on another run's branch is refused");
  assert.equal(bash("gh pr create --base nbf-1-fit --draft --title t --body b"), 2, "and a draft one on a drafts-on machine");
  assert.equal(bash("gh pr create --base main --draft --title t --body b"), 0, "POSITIVE CONTROL: a draft based on the default branch");
  assert.equal(ready("gh pr create --title t --body b"), 0, "and one with no base, which GitHub puts on the default branch");
  assert.equal(ready("gh pr ready 12"), 2, "a pull request named by number is none the hook can tie to the run, so it is still refused");
  assert.equal(toolVerdict("Write", { file_path: "/state/tickets/NBF-1/ready-run", content: "\n" }).code, 2, "no worker writes the ready mark with a file tool");
  assert.equal(bash("touch /state/tickets/NBF-1/ready-run"), 2, "no worker writes the ready mark with a command");
});

test("A11-358: a drafts-off run marks its own pull requests ready, and a drafts-on run still may not", () => {
  const toolchain60 = "https://github.com/a11ign/toolchain/pull/60";
  const onReady = (command: string, opened: readonly string[] = []) => toolVerdict("Bash", { command }, { ready: true, opened }).code;
  assert.equal(bash("gh pr ready"), 2, "POSITIVE CONTROL: a drafts-on run is refused it, with no argument too");
  assert.equal(onReady("gh pr ready"), 0, "the pull request of the run's branch, with no argument");
  assert.equal(onReady("gh pr ready && echo marked"), 0, "no argument, followed by another command");
  assert.equal(onReady(`gh pr ready ${toolchain60}`, [toolchain60]), 0, "a pull request the run opened, by the URL its creating command printed");
  assert.equal(onReady(`gh pr ready ${toolchain60}`), 2, "a URL the run did not open");
  assert.equal(onReady(`gh pr ready ${toolchain60}1`, [toolchain60]), 2, "a URL that only starts with one it opened");
  const refused: readonly (readonly [string, string])[] = [
    ["gh pr ready 60", "a number names a pull request in the repository the shell is in, which the hook cannot tie to the run"],
    ["gh pr ready some-branch", "a branch name too"],
    ["gh pr ready --undo", "turning one back into a draft is never the run's"],
    [`gh pr ready ${toolchain60} --undo`, "nor an opened one"],
  ];
  for (const [command, why] of refused) assert.equal(onReady(command, [toolchain60]), 2, why);
  assert.equal(toolVerdict("Bash", { command: `gh pr ready ${toolchain60}` }, { opened: [toolchain60] }).code, 2, "a drafts-on run is refused a pull request it opened: the mark decides, not the record");
  assert.match(toolVerdict("Bash", { command: "gh pr ready 60" }, { ready: true }).say[0], /no argument, or with the URL of a pull request this run opened/);
});

test("A11-358: the hook records the pull request a creating command printed, once, and no worker writes the record", () => {
  const directory = temporaryDirectory("ticket-opened-");
  const created = (command: string, stdout: string) => main(JSON.stringify({ tool_name: "Bash", tool_input: { command }, tool_response: { stdout } }), ["post-tool-use", directory]);
  const recorded = () => (existsSync(join(directory, OPENED_FILE)) ? readFileSync(join(directory, OPENED_FILE), "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
  assert.deepEqual(created("gh pr create --title t --body b", "Creating pull request for x into main in a11ign/toolchain\n\nhttps://github.com/a11ign/toolchain/pull/60\n"), { code: 0, say: [] });
  assert.deepEqual(recorded(), [{ repo: "a11ign/toolchain", url: "https://github.com/a11ign/toolchain/pull/60" }]);
  created("gh pr create --title t --body b", "https://github.com/a11ign/toolchain/pull/60\n");
  assert.equal(recorded().length, 1, "the same address is not written twice");
  created("pr:open create --title t --body-file b.md", "https://github.com/a11ign/lab/pull/159\n");
  assert.deepEqual(recorded().map(({ repo }) => repo), ["a11ign/toolchain", "a11ign/lab"], "the tool's own create is recorded too");
  created("grep -rn 'gh pr create' docs/", "docs/a.md:3: https://github.com/a11ign/toolchain/pull/70\n");
  created("cd ../lab && gh pr create --title t", "https://github.com/a11ign/lab/pull/160\n");
  assert.deepEqual(recorded().map(({ url }) => url).slice(-1), ["https://github.com/a11ign/lab/pull/160"], "a creating command after a cd is recorded; one that only names it in an argument is not");
  assert.equal(recorded().length, 3);
  writeFileSync(join(directory, OPENED_FILE), recorded().slice(0, 2).map((pull) => `${JSON.stringify(pull)}\n`).join(""));
  created("gh pr view 60", "https://github.com/a11ign/toolchain/pull/61\n");
  created("echo https://github.com/a11ign/toolchain/pull/62", "https://github.com/a11ign/toolchain/pull/62\n");
  assert.equal(recorded().length, 2, "a command that does not create one records nothing, whatever it prints");
  assert.equal(main(JSON.stringify({ tool_name: "Read", tool_input: {}, tool_response: "https://github.com/a11ign/toolchain/pull/63" }), ["post-tool-use", directory]).code, 0);
  assert.equal(recorded().length, 2, "and a tool other than Bash records nothing");
  assert.equal(toolVerdict("Write", { file_path: `/state/tickets/NBF-1/${OPENED_FILE}`, content: "{}" }).code, 2, "no worker writes the record with a file tool");
  assert.equal(bash(`echo '{}' >> /state/tickets/NBF-1/${OPENED_FILE}`), 2, "no worker writes the record with a command");
  const blocked = temporaryDirectory("ticket-opened-").concat("/missing");
  const refused = main(JSON.stringify({ tool_name: "Bash", tool_input: { command: "gh pr create" }, tool_response: { stdout: "https://github.com/a11ign/lab/pull/9\n" } }), ["post-tool-use", blocked]);
  assert.equal(refused.code, 2, "a record that cannot be written is said out loud");
  assert.match(refused.say[0], /https:\/\/github.com\/a11ign\/lab\/pull\/9 was opened, but opened-pulls.jsonl cannot be written/);
});

test("A11-358: a drafts-off run marks the pull request it opened ready by its URL, from the record the hook made", () => {
  const directory = temporaryDirectory("ticket-opened-");
  const url = "https://github.com/a11ign/toolchain/pull/60";
  writeFileSync(join(directory, READY_FILE), "\n");
  const ready = (command: string) => main(JSON.stringify({ tool_name: "Bash", tool_input: { command } }), ["pre-tool-use", directory]).code;
  assert.equal(ready(`gh pr ready ${url}`), 2, "before it opened one, the URL is none of its own");
  main(JSON.stringify({ tool_name: "Bash", tool_input: { command: "gh pr create --title t" }, tool_response: { stdout: `${url}\n` } }), ["post-tool-use", directory]);
  assert.equal(ready(`gh pr ready ${url}`), 0, "after the record, it is");
  assert.equal(ready("gh pr ready"), 0, "and the pull request of its branch with no argument");
  rmSync(join(directory, READY_FILE));
  assert.equal(ready(`gh pr ready ${url}`), 2, "without the mark the record lifts nothing");
});

test("A11-550: the hook records no address from a creating command whose output has no line of its own for it, and says so; it records the real one when the line is there", () => {
  const directory = temporaryDirectory("ticket-opened-");
  const created = (stdout: string) => main(JSON.stringify({ tool_name: "Bash", tool_input: { command: "pr:open create --title t --body-file b.md" }, tool_response: { stdout } }), ["post-tool-use", directory]);
  const recorded = () => (existsSync(join(directory, OPENED_FILE)) ? readFileSync(join(directory, OPENED_FILE), "utf8") : "");
  const cut = created(`ticket:serve: https://github.com/x/nbl-ui-netbox/pull/1: started\n`.repeat(10));
  assert.equal(cut.code, 0, "the command is not undone");
  assert.match(cut.say.join("\n"), /^ticket:hook: a command that creates a pull request ran, but its address is not on a line of its own in what it printed .*name it in your outcome$/);
  assert.equal(recorded(), "", "and the fixture address in the log is not recorded");
  assert.deepEqual(created("https://github.com/a11ign/agent-org/pull/2191\n"), { code: 0, say: [] });
  assert.equal(recorded(), `{"repo":"a11ign/agent-org","url":"https://github.com/a11ign/agent-org/pull/2191"}\n`);
  const other = main(JSON.stringify({ tool_name: "Bash", tool_input: { command: "gh pr view 60" }, tool_response: { stdout: "no address" } }), ["post-tool-use", directory]);
  assert.deepEqual(other, { code: 0, say: [] }, "a command that creates none says nothing");
});

test("A11-358: the hook says when the record of the pull requests a run opened cannot be read whole, and marks nothing ready by an address it did not read", () => {
  const directory = temporaryDirectory("ticket-opened-");
  const url = "https://github.com/a11ign/toolchain/pull/60";
  writeFileSync(join(directory, READY_FILE), "\n");
  writeFileSync(join(directory, OPENED_FILE), `{"repo":"a11ign/toolchain","url":"${url}"}\n{torn\n`);
  const answer = main(JSON.stringify({ tool_name: "Bash", tool_input: { command: `gh pr ready ${url}` } }), ["pre-tool-use", directory]);
  assert.equal(answer.code, 0, "the address it did read is the run's");
  assert.match(answer.say.join("\n"), /ticket:hook: 1 of 2 lines of opened-pulls\.jsonl are not a pull request, so only the pull requests it did read may be marked ready by URL\./);
  const other = main(JSON.stringify({ tool_name: "Bash", tool_input: { command: "gh pr ready https://github.com/a11ign/lab/pull/159" } }), ["pre-tool-use", directory]);
  assert.equal(other.code, 2, "one it did not read is refused");
});

test("HEY-184: a pull request is based on the repository's default branch, read in the worker's tree: a create or an edit onto another branch is refused, with what to do", () => {
  const develop = { defaultBranch: () => "develop" };
  for (const refused of ["gh pr create --base other --title t", "gh pr create --draft -B other", "gh pr create --base=other", "gh pr create -Bother", "gh pr edit 12 --base other", "gh pr edit 12 -B other",
    "git push origin x && gh pr create --base 'other' --title t", "gh pr create --title \"a b\" --base \"other\""]) {
    assert.equal(verdict(refused).code, 2, refused);
  }
  assert.match(verdict("gh pr create --base other").say[0], /based on the default branch `main`, not `other`.*git fetch origin && git rebase origin\/main.*waitingOn/);
  for (const allowed of ["gh pr create --base main --title t", "gh pr create --title t", "gh pr edit 12 --title t", "gh pr edit 12 --base main", "git log --base other"]) {
    assert.equal(verdict(allowed).code, 0, allowed);
  }
  assert.equal(verdict("gh pr create --base develop", develop).code, 0, "a repository whose default branch is develop opens on it");
  assert.match(verdict("gh pr create --base main", develop).say[0], /default branch `develop`, not `main`/);
  assert.equal(verdict("gh pr create --title \"fix --base other\" --body 'say --base x'").code, 0, "a flag inside a quoted title or body is no flag");
});

test("the default branch is read only for a pull request command that names a base: a `-B` in a path starts no git", () => {
  const reads: string[] = [];
  const verdict = (command: string) => toolVerdict("Bash", { command }, { ready: true, defaultBranch: () => { reads.push(command); return "main"; } }).code;
  for (const command of ["cat /tmp/ticket-hook-writer-Bx12ab/notes", "git log --base other", "gh pr create --title t --body-file /tmp/plan-Bx/body.md"]) assert.equal(verdict(command), 0, command);
  assert.deepEqual(reads, []);
  assert.equal(verdict("gh pr create --base other"), 2);
  assert.deepEqual(reads, ["gh pr create --base other"], "POSITIVE CONTROL: a named base is held against the default branch");
});
