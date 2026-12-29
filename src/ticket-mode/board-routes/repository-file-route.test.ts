/**
 * A11-505: the board's repository file route reads one path of a repository of the board's organisation through the code host, and refuses any other before it asks
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { testEach } from "../../lib/test-each.ts";
import type { RepositoryPathRead } from "../../plugins/contracts/code-host-repository-path.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { repositoryPathKey } from "../../plugins/fakes/repository/code-host-repository-path.ts";
import { mcpRoutes } from "./mcp-routes.ts";
import { pathOf, refOf, repositoryOf } from "./repository-file-route.ts";

const BELL = "\u{7}";
const REPOSITORIES = ["a11ign/agent-org", "a11ign/lab", "a11ign/control"];
const FILE: RepositoryPathRead = { repository: "a11ign/agent-org", path: "docs/human-waits.md", ref: null, kind: "file", sha: "1".repeat(40), size: 7, text: "# Waits" };

/** A fake code host holding `answers`, and the route over it through `mcpRoutes` for a board that works in `repositories`, as the board serves it. */
function board(answers: readonly RepositoryPathRead[] = [FILE], repositories: readonly string[] = REPOSITORIES) {
  const host = createFakeCodeHost();
  for (const answer of answers) host.repoPaths.answers.set(repositoryPathKey(answer.repository, answer.path, answer.ref ?? undefined), answer);
  const dependencies = { source: {} as never, now: () => 0, codeHost: host, repositories: async () => repositories };
  const read = async (query: Readonly<Record<string, string | undefined>>) => {
    const given = Object.entries(query).filter((entry): entry is [string, string] => entry[1] !== undefined);
    const answer = await mcpRoutes(dependencies, { method: "GET", path: "/api/repo-file", body: {}, query: new URLSearchParams(given) });
    return present(answer, "the answer to the repository file request");
  };
  return { host, dependencies, read };
}

test("A11-505: a bare name is resolved against the board's repositories, and the code host is asked with no ref for the default branch", async () => {
  const { host, read } = board();
  assert.deepEqual(await read({ repo: "agent-org", path: "docs/human-waits.md" }), [200, FILE]);
  assert.deepEqual(host.repoPaths.asked, [{ repository: "a11ign/agent-org", path: "docs/human-waits.md", ref: undefined }]);
});

test("A11-505: a ref is passed to the code host as given, and an owner/name of the organisation is read as named", async () => {
  const atTag: RepositoryPathRead = { ...FILE, ref: "v0.374.4" };
  const { host, read } = board([atTag]);
  assert.deepEqual(await read({ repo: "A11IGN/Agent-Org", path: "/docs/human-waits.md", ref: "v0.374.4" }), [200, atTag]);
  assert.deepEqual(host.repoPaths.asked, [{ repository: "a11ign/agent-org", path: "docs/human-waits.md", ref: "v0.374.4" }], "the board's own spelling, and the leading slash dropped");
});

test("A11-505: a repository of the organisation the board does not clone is read", async () => {
  const readme: RepositoryPathRead = { ...FILE, repository: "a11ign/.github", path: "README.md" };
  const { host, read } = board([readme]);
  assert.deepEqual(await read({ repo: "a11ign/.github", path: "README.md" }), [200, readme]);
  assert.equal(host.repoPaths.asked.length, 1);
});

test("A11-505: a directory answers its listing", async () => {
  const root: RepositoryPathRead = { repository: "a11ign/lab", path: "", ref: null, kind: "directory", entries: [{ name: "src", path: "src", type: "dir", size: 0 }] };
  const { read } = board([root]);
  assert.deepEqual(await read({ repo: "lab", path: "" }), [200, root]);
  assert.deepEqual(await read({ repo: "lab", path: "/" }), [200, root]);
});

testEach("A11-505: a repository outside the organisation, or one the board cannot name, is refused before the code host is asked", [
  { name: "another owner", query: { repo: "other-org/x", path: "README.md" }, status: 403, error: "other-org/x is outside the board's organisation: repo_file reads only repositories of a11ign" },
  { name: "an unknown bare name", query: { repo: "nope", path: "README.md" }, status: 400, error: "no repository of the board is named nope (the board's repositories are a11ign/agent-org, a11ign/lab, a11ign/control): name it as owner/name" },
  { name: "a repository named by dots", query: { repo: "a11ign/..", path: "x/contents/y" }, status: 400, error: "repo must name an owner and a repository, not \"a11ign/..\"" },
  { name: "a bare name of dots", query: { repo: "..", path: "README.md" }, status: 400, error: "repo must be a repository the board works in, as owner/name or name, not \"..\"" },
  { name: "a malformed name", query: { repo: "a/b/c", path: "README.md" }, status: 400, error: "repo must be a repository the board works in, as owner/name or name, not \"a/b/c\"" },
  { name: "a path that climbs", query: { repo: "lab", path: "docs/../../etc/passwd" }, status: 400, error: "path must name each folder once, with no empty, \".\" or \"..\" part: \"docs/../../etc/passwd\"" },
  { name: "an empty segment", query: { repo: "lab", path: "docs//a.md" }, status: 400, error: "path must name each folder once, with no empty, \".\" or \"..\" part: \"docs//a.md\"" },
  { name: "a backslash", query: { repo: "lab", path: String.raw`docs\a.md` }, status: 400, error: "path must not hold a backslash or a control character" },
  { name: "a ref that climbs", query: { repo: "lab", path: "a.md", ref: "main..x" }, status: 400, error: "ref must be a branch, a tag or a commit, such as main or v0.374.4, not \"main..x\"" },
  { name: "a ref with a space", query: { repo: "lab", path: "a.md", ref: "a b" }, status: 400, error: "ref must be a branch, a tag or a commit, such as main or v0.374.4, not \"a b\"" },
], async ({ query, status, error }) => {
  const { host, read } = board();
  assert.deepEqual(await read(query), [status, { error }]);
  assert.deepEqual(host.repoPaths.asked, [], "the code host is not asked");
});

test("A11-505: a bare name two of the board's repositories share is refused, listing both", async () => {
  const { host, read } = board([], ["a11ign/lab", "a11ign-labs/lab"]);
  assert.deepEqual(await read({ repo: "lab", path: "a.md" }), [400, { error: "lab names 2 of the board's repositories (a11ign/lab, a11ign-labs/lab): name it as owner/name" }]);
  assert.deepEqual(host.repoPaths.asked, []);
});

test("A11-505: a board that names no repositories reads none", async () => {
  const { read } = board([], []);
  assert.deepEqual(await read({ repo: "a11ign/lab", path: "a.md" }), [400, { error: "the board names no repositories, so it reads no repository's files" }]);
});

test("A11-505: missing is a 404 naming the repository, path and ref; a read the host could not make is a 503; a host without readRepoPath is a 400", async () => {
  const { host, dependencies, read } = board();
  assert.deepEqual(await read({ repo: "lab", path: "nope.md", ref: "main" }),
    [404, { error: "the code host has no a11ign/lab:nope.md at main: the repository, the path or the ref does not exist, or the workers' GitHub identity cannot see it" }]);
  host.repoPaths.answers.set(repositoryPathKey("a11ign/lab", "a.md"), null);
  assert.deepEqual(await read({ repo: "lab", path: "a.md" }), [503, { error: "could not read a11ign/lab:a.md at the default branch from the code host: it did not answer, or answered what could not be read" }]);
  const older = { ...dependencies, codeHost: { ...host, readRepoPath: undefined } };
  assert.deepEqual(await mcpRoutes(older, { method: "GET", path: "/api/repo-file", body: {}, query: new URLSearchParams({ repo: "lab", path: "a.md" }) }),
    [400, { error: "this instance's code host cannot read a repository's files (its plugin does not implement readRepoPath, code host contract 4.5)" }]);
});

test("A11-505: the route answers only GET /api/repo-file", async () => {
  const { dependencies } = board();
  assert.equal(await mcpRoutes(dependencies, { method: "POST", path: "/api/repo-file", body: {}, query: new URLSearchParams({ repo: "lab", path: "a.md" }) }), undefined);
  assert.equal(await mcpRoutes(dependencies, { method: "GET", path: "/api/repo-files", body: {}, query: new URLSearchParams() }), undefined);
});

test("A11-505: the pure checks: a repository, a path and a ref", () => {
  assert.deepEqual(repositoryOf("Lab", REPOSITORIES), { repository: "a11ign/lab" });
  assert.deepEqual(pathOf(""), "");
  assert.deepEqual(pathOf("docs/"), "docs", "one trailing slash names the folder");
  assert.deepEqual(pathOf("a/./b"), { error: "path must name each folder once, with no empty, \".\" or \"..\" part: \"a/./b\"" });
  assert.deepEqual(pathOf(`a${BELL}b`), { error: "path must not hold a backslash or a control character" });
  assert.equal(refOf(null), undefined);
  assert.equal(refOf(""), undefined);
  assert.equal(refOf("admin/a11-505-x"), "admin/a11-505-x");
});
