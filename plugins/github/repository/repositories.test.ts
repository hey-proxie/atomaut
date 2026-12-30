import assert from "node:assert/strict";
import { test } from "node:test";

import { fakePluginDependencies } from "../../../src/plugins/fakes/dependencies.ts";
import { hasFeatures } from "../../../src/plugins/has-features.ts";
import type { ExecOptions } from "../../../src/plugins/manifest.ts";
import type { ExecResult } from "../../../src/plugins/manifest/dependencies.types.ts";
import { create } from "../index.ts";
import { CLONE_TIMEOUT_MS, cloneCommand, createRepositories, REPOSITORY_LIST_LIMIT, repositoryOfRemote } from "./repositories.ts";
import type { AskedCall, ExecAnswer, RecordedCallOptions, RecordedExecCall } from "./repositories.types.ts";

const ok = (stdout: string): ExecResult => ({ status: 0, stdout, stderr: "" });

/**
 * An `exec` that records what it was asked to run and answers `answer(args)`.
 * @param answer the result given for each argument list it is asked to run
 */
function recording(answer: ExecAnswer) {
  const calls: RecordedExecCall[] = [];
  const exec = (file: string, arguments_: readonly string[], options?: unknown): ExecResult => {
    calls.push({ file, args: arguments_, options });
    return answer(arguments_);
  };
  return { calls, exec };
}

const GITHUB = (arguments_: readonly string[]): ExecResult => {
  const text = arguments_.join(" ");
  if (text === "api user --jq .login") return ok("octo\n");
  if (text === "api user/orgs --paginate --jq .[].login") return ok("zeta-org\nacme\n");
  if (arguments_[0] === "repo" && arguments_[1] === "list") {
    const owner = arguments_[2].startsWith("--") ? "octo" : arguments_[2];
    return ok(JSON.stringify([{ name: "zed", nameWithOwner: `${owner}/zed` }, { name: "alpha", nameWithOwner: `${owner}/alpha` }]));
  }
  return { status: 1, stdout: "", stderr: "gh: Not Found (HTTP 404)\n" };
};

test("owners are the signed-in account first, then the organisations by login, read as the person's own login", () => {
  const { calls, exec } = recording(GITHUB);
  assert.deepEqual(createRepositories({ exec }).readOwners(), [{ login: "octo", kind: "account" }, { login: "acme", kind: "organisation" }, { login: "zeta-org", kind: "organisation" }]);
  assert.deepEqual(calls.map(({ args }) => args.join(" ")), ["api user --jq .login", "api user/orgs --paginate --jq .[].login"]);
  for (const { file, options } of calls) {
    assert.equal(file, "gh");
    assert.deepEqual((options as RecordedCallOptions).env, {}, "no role environment: the person's own login");
  }
});

test("owners are null when the login or the organisations cannot be read", () => {
  assert.equal(createRepositories({ exec: recording(() => ({ status: 1, stdout: "", stderr: "gh: not logged in" })).exec }).readOwners(), null);
  assert.equal(createRepositories({ exec: recording((arguments_) => (arguments_[1] === "user" ? ok("octo\n") : { status: 1, stdout: "", stderr: "HTTP 403" })).exec }).readOwners(), null);
});

test("the account's repositories are listed with no owner argument, an organisation's with its login, archived ones left out, by name", () => {
  const { calls, exec } = recording(GITHUB);
  const repositories = createRepositories({ exec });
  assert.deepEqual(repositories.readRepositories({ login: "octo", kind: "account" }), [{ name: "alpha", fullName: "octo/alpha" }, { name: "zed", fullName: "octo/zed" }]);
  assert.deepEqual(repositories.readRepositories({ login: "acme", kind: "organisation" }), [{ name: "alpha", fullName: "acme/alpha" }, { name: "zed", fullName: "acme/zed" }]);
  assert.deepEqual(calls.map(({ args }) => args.join(" ")), [
    `repo list --no-archived --limit ${REPOSITORY_LIST_LIMIT} --json name,nameWithOwner`,
    `repo list acme --no-archived --limit ${REPOSITORY_LIST_LIMIT} --json name,nameWithOwner`,
  ]);
});

test("a list at its limit is null, not a partial list; so are a failing call and an answer of another shape", () => {
  const owner = { login: "acme", kind: "organisation" } as const;
  const full = Array.from({ length: REPOSITORY_LIST_LIMIT }, (_, at) => ({ name: `r${at}`, nameWithOwner: `acme/r${at}` }));
  assert.equal(createRepositories({ exec: recording(() => ok(JSON.stringify(full))).exec }).readRepositories(owner), null);
  const justUnder = createRepositories({ exec: recording(() => ok(JSON.stringify(full.slice(1)))).exec }).readRepositories(owner);
  assert.equal(justUnder?.length, REPOSITORY_LIST_LIMIT - 1);
  assert.equal(createRepositories({ exec: recording(() => ({ status: 1, stdout: "", stderr: "HTTP 404" })).exec }).readRepositories(owner), null);
  assert.equal(createRepositories({ exec: recording(() => ok("{}")).exec }).readRepositories(owner), null);
  assert.equal(createRepositories({ exec: recording(() => ok("[{\"name\":1}]")).exec }).readRepositories(owner), null);
});

test("a remote URL names its repository in every form a checkout's origin takes, and another host's names none", () => {
  const lab = { name: "lab", fullName: "a11ign/lab" };
  for (const url of ["https://github.com/a11ign/lab", "https://github.com/a11ign/lab.git", "https://github.com/a11ign/lab/", "https://github.com/a11ign/lab.git", "git@github.com:a11ign/lab.git", "git@github.com:a11ign/lab",
    "ssh://git@github.com/a11ign/lab.git", "git+https://github.com/a11ign/lab.git", "https://GitHub.com/a11ign/lab.git", "https://x-access-token:abc@github.com/a11ign/lab.git", "  https://github.com/a11ign/lab.git\n"]) {
    assert.deepEqual(repositoryOfRemote(url), lab, url);
  }
  assert.deepEqual(repositoryOfRemote("git@github.com:A11ign/Lab.Site.git"), { name: "Lab.Site", fullName: "A11ign/Lab.Site" }, "the owner and name as written, dots kept");
  for (const url of ["https://gitlab.com/a11ign/lab.git", "git@gitlab.com:a11ign/lab.git", "https://github.com.evil.example/a11ign/lab", "https://github.com/a11ign", "https://github.com/a11ign/lab/tree/main", "/home/me/lab", ""]) {
    assert.equal(repositoryOfRemote(url), null, url);
  }
});

test("the clone command is what a person would type, with a path a shell would split quoted", () => {
  assert.equal(cloneCommand("a11ign/lab", "/home/me/repos/lab"), "gh repo clone a11ign/lab /home/me/repos/lab");
  assert.equal(cloneCommand("a11ign/lab", "/home/me/my repos/lab"), "gh repo clone a11ign/lab '/home/me/my repos/lab'");
});

test("a clone runs `gh repo clone` as the person's own login with a ten-minute cut, and answers null once cloned", () => {
  const { calls, exec } = recording(() => ok(""));
  assert.equal(createRepositories({ exec }).cloneRepository("a11ign/lab", "/work/lab"), null);
  assert.deepEqual(calls, [{ file: "gh", args: ["repo", "clone", "a11ign/lab", "/work/lab"], options: { timeoutMs: CLONE_TIMEOUT_MS, env: {} } }]);
  assert.equal(CLONE_TIMEOUT_MS, 600_000);
});

test("a failed clone answers the first line gh printed, and a gh that cannot start answers why", () => {
  const refused = recording(() => ({ status: 1, stdout: "", stderr: "\nfatal: repository 'https://github.com/a11ign/lab/' not found\nmore\n" }));
  assert.equal(createRepositories({ exec: refused.exec }).cloneRepository("a11ign/lab", "/work/lab"), "fatal: repository 'https://github.com/a11ign/lab/' not found");
  const absent = recording(() => ({ status: null, stdout: "", stderr: "spawnSync gh ENOENT" }));
  assert.equal(createRepositories({ exec: absent.exec }).cloneRepository("a11ign/lab", "/work/lab"), "spawnSync gh ENOENT");
  const silent = recording(() => ({ status: 1, stdout: "", stderr: "" }));
  assert.match(createRepositories({ exec: silent.exec }).cloneRepository("a11ign/lab", "/work/lab") ?? "", /Command failed: gh repo clone a11ign\/lab \/work\/lab/);
});

test("A11-282: the organisation's repositories are listed through execAsync as readRepositories lists them, and never through exec, which holds the process still", async () => {
  const synchronous: string[] = [];
  const asynchronous: string[] = [];
  const dependencies = fakePluginDependencies({
    exec: (_file, arguments_) => { synchronous.push(arguments_.join(" ")); return GITHUB(arguments_); },
    execAsync: (_file, arguments_) => { asynchronous.push(arguments_.join(" ")); return Promise.resolve(GITHUB(arguments_)); },
  });
  const repositories = createRepositories(dependencies);
  const owner = { login: "acme", kind: "organisation" } as const;
  const listed = await repositories.readRepositoriesAsync?.(owner);
  assert.deepEqual(listed, [{ name: "alpha", fullName: "acme/alpha" }, { name: "zed", fullName: "acme/zed" }]);
  assert.deepEqual(listed, repositories.readRepositories(owner), "the same list the synchronous read gives");
  assert.deepEqual(asynchronous, [`repo list acme --no-archived --limit ${REPOSITORY_LIST_LIMIT} --json name,nameWithOwner`]);
  assert.deepEqual(synchronous, [`repo list acme --no-archived --limit ${REPOSITORY_LIST_LIMIT} --json name,nameWithOwner`], "only the synchronous read above ran through exec");
});

test("A11-282: an asynchronous list is null for a failing call, an answer of another shape and a list at its limit, as the synchronous one is", async () => {
  const owner = { login: "acme", kind: "organisation" } as const;
  const listing = (answer: ExecResult) => {
    const repositories = createRepositories(fakePluginDependencies({ execAsync: () => Promise.resolve(answer) }));
    assert.ok(hasFeatures(repositories, "readRepositoriesAsync"));
    return repositories.readRepositoriesAsync(owner);
  };
  assert.equal(await listing({ status: 1, stdout: "", stderr: "gh: not logged in" }), null);
  assert.equal(await listing(ok('{"not":"a list"}')), null);
  const atLimit = ok(JSON.stringify(Array.from({ length: REPOSITORY_LIST_LIMIT }, (_, at) => ({ name: `r${at}`, nameWithOwner: `acme/r${at}` }))));
  assert.equal(await listing(atLimit), null);
});

test("HEY-75: listRepositories names the workers' folder it is given, checks it holds a token, and says why it could not list", () => {
  const owner = { login: "acme", kind: "organisation" } as const;
  const asked: AskedCall[] = [];
  const answering = (listed: ExecResult) => (file: string, arguments_: readonly string[], options?: ExecOptions): ExecResult => {
    asked.push({ said: `${file} ${arguments_.slice(0, 2).join(" ")}`, env: options?.env });
    if (arguments_[0] === "auth") return ok("ghs_token\n");
    return arguments_[1] === "rate_limit" ? ok(JSON.stringify({ resources: { core: { remaining: 0, reset: 1_800_000_000 } } })) : listed;
  };
  const list = (listed: ExecResult) => createRepositories({ exec: answering(listed), env: {} }, "/home/agent/workers/gh").listRepositories(owner);
  const webRepositoryJson = JSON.stringify([{ name: "web", nameWithOwner: "acme/web" }]);
  assert.deepEqual(list(ok(webRepositoryJson)), [{ name: "web", fullName: "acme/web" }]);
  assert.deepEqual(asked, ["gh auth token", "gh repo list"].map((said) => ({ said, env: { GH_CONFIG_DIR: "/home/agent/workers/gh" } })));
  assert.deepEqual(list({ status: 1, stdout: "", stderr: "HTTP 403: API rate limit exceeded" }), { rateLimitedUntil: "2027-01-15T08:00:00Z" });
  assert.deepEqual(list({ status: 1, stdout: "", stderr: "HTTP 500: broken\nmore" }), { unreadable: "HTTP 500: broken" });
  assert.deepEqual(list(ok("{}")), { unreadable: `\`gh repo list\` answered another shape, or a list cut off at ${REPOSITORY_LIST_LIMIT}` });
});

const folderOf = (environment: Record<string, string>) => {
  const seen: unknown[] = [];
  const exec = (_file: string, arguments_: readonly string[], options?: ExecOptions): ExecResult => {
    seen.push(options?.env?.GH_CONFIG_DIR);
    return ok(arguments_[0] === "auth" ? "ghs_token\n" : "[]");
  };
  const { repositories } = create({ gh: { workers: "/home/agent/workers" } }, fakePluginDependencies({ exec, env: environment }));
  assert.ok(hasFeatures(repositories, "listRepositories"));
  repositories.listRepositories({ login: "acme", kind: "organisation" });
  return seen;
};

test("HEY-75: the code host lists as the environment's GH_CONFIG_DIR, else as the host file's workers' folder", () => {
  assert.deepEqual(folderOf({}), ["/home/agent/workers/gh", "/home/agent/workers/gh"]);
  assert.deepEqual(folderOf({ GH_CONFIG_DIR: "/mine" }), ["/mine", "/mine"]);
});
