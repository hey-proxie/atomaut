// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper runs against a stub `gh-real` that writes a file, so no real `gh` is reached and there is no network call.
/**
 * The two things of `gh-identity-declared.test.ts` that need a process of their own: the `gh` wrapper, a shell script, and a host declaration that cannot be read. `homeHostConfig` memoises its read for the life of the process, so that refusal is provoked in a subprocess, and the file must name a primary project that exists because project-config.ts reads that first.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { temporaryDirectory, temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { configDirectory } from "./gh-identity-declared.test.support.ts";
import type { RouteExpectation } from "./gh-identity-declared.types.ts";

const REPO = HOME_CHECKOUT;

test("#1984: an unreadable host declaration degrades to UNKNOWN rather than crashing the caller", () => {
  const script = `
    import(${JSON.stringify(new URL("../../gh/gh-identity.ts", import.meta.url).href)}).then((m) => {
      const account = m.declaredGhAccount({ env: {} });
      process.stdout.write(JSON.stringify(account));
    });
  `;
  const directory = temporaryDirectory("gh-identity-bad-host-");
  const hostFile = join(directory, "host.json");
  writeFileSync(hostFile, JSON.stringify({ schema: 1, primary: "a11ign", projects: [{ id: "a11ign", checkout: REPO }] }));
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: { ...process.env, ATOMAUT_HOST: hostFile },
  });
  const account = JSON.parse(out);
  assert.equal(account.login, null);
  assert.match(account.source, /UNKNOWN/);
  assert.match(account.source, /host declaration could not be read/);
});

/** The wrapper text, rendered with a regex because host-units.ts needs the project's git history. */
const WRAPPER_FILE = (() => {
  const text = readFileSync(fileURLToPath(new URL("../../../plugins/github/wrapper/gh", import.meta.url)), "utf8");
  const rendered = join(temporaryDirectoryForFile("gh-refuse-render-"), "gh");
  writeFileSync(rendered, text.replaceAll(/@@([A-Za-z0-9]+)@@/g, "/nonexistent/$1"), { mode: 0o755 });
  return rendered;
})();
/** A status nothing else here returns, so it can only have come from the stub. */
const STUB_STATUS = 7;

const assertRouteNamesConfig = (run: ReturnType<typeof wrapperSandbox>["run"], { what, env, config }: RouteExpectation) => {
  const result = run(env);
  assert.equal(result.reached, true, `${what}: the stub ran`);
  assert.equal(result.status, STUB_STATUS, `${what}: gh-real's own status is the wrapper's`);
  assert.equal(result.stdout.trim(), `CONFIG=<${config}>`, what);
  assert.doesNotMatch(result.stderr, /no workspace id and no GH_CONFIG_DIR/, what);
};

const withWrapperSandbox = (run: (sandbox: ReturnType<typeof wrapperSandbox>) => void) => {
  const sandbox = wrapperSandbox();
  run(sandbox);
};

/** The wrapper runs with an environment built from nothing, never from process.env, because the test runner may itself run in a workspace or under a config dir. */
function wrapperSandbox() {
  const root = temporaryDirectory("gh-refuse-");
  const marker = join(root, "reached");
  const ledger = join(root, "ledger.tsv");
  const stub = join(root, "gh-real");
  writeFileSync(stub, `#!/bin/sh\necho "reached" > "${marker}"\necho "CONFIG=<\${GH_CONFIG_DIR-UNSET}>"\nexit ${STUB_STATUS}\n`, { mode: 0o755 });
  const workersDirectory = join(root, "workers");
  const leadsDirectory = join(root, "leads");
  for (const directory of [workersDirectory, leadsDirectory]) configDirectory(join(directory, "gh"), "a-bot");
  writeFileSync(join(leadsDirectory, "workspaces.txt"), "w6\n");
  const run = (environment: Record<string, string>) => {
    const result = spawnSync("sh", [WRAPPER_FILE, "api", "user"], { encoding: "utf8", env: {
      PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, A11Y_WORKERS_DIR: workersDirectory, A11Y_LEADS_DIR: leadsDirectory, A11Y_GH_LEDGER: ledger, ...environment } });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, reached: existsSync(marker), ledgerWritten: existsSync(ledger) };
  };
  return { workersDirectory, leadsDirectory, run };
}

test("#3642: with no HERDR_WORKSPACE_ID and no GH_CONFIG_DIR the wrapper REFUSES, runs nothing, names both bot dirs and writes no ledger line", () => {
  withWrapperSandbox(({ workersDirectory, leadsDirectory, run }) => {
    const result = run({});
    assert.notEqual(result.status, 0, "a refusal is a non-zero exit");
    assert.notEqual(result.status, STUB_STATUS, "and it is the wrapper's own, not the stub's");
    assert.equal(result.reached, false, "gh-real never ran: this is the whole point, the call would have been the human's");
    assert.equal(result.stdout, "", "nothing on stdout for a caller to parse as an answer");
    assert.match(result.stderr, /no workspace id and no GH_CONFIG_DIR/);
    assert.ok(result.stderr.includes(`${workersDirectory}/gh`), "names the workers dir");
    assert.ok(result.stderr.includes(`${leadsDirectory}/gh`), "names the leads dir");
    assert.match(result.stderr, /export GH_CONFIG_DIR=/, "and says what to do about it");
    assert.equal(result.stderr.trimEnd().split("\n").length, 1, "ONE line: `git push` shows its credential helper's stderr and a caller reads it there");
    assert.equal(result.ledgerWritten, false, "a refusal that ran no call writes no ledger line");
  });
});

test("#3642: an EMPTY HERDR_WORKSPACE_ID and an EMPTY GH_CONFIG_DIR are unset to the wrapper, so they refuse too", () => {
  withWrapperSandbox(({ run }) => {
    const result = run({ HERDR_WORKSPACE_ID: "", GH_CONFIG_DIR: "" });
    assert.notEqual(result.status, 0);
    assert.equal(result.reached, false);
    assert.match(result.stderr, /no workspace id and no GH_CONFIG_DIR/);
  });
});

test("#3642: the routes that name an account are UNCHANGED -- an explicit GH_CONFIG_DIR, a workspace id, a leads id (the refusal's positive control)", () => {
  withWrapperSandbox(({ workersDirectory, leadsDirectory, run }) => {
    const cases: [string, Record<string, string>, string][] = [
      ["an explicit GH_CONFIG_DIR, no workspace", { GH_CONFIG_DIR: "/somewhere/else" }, "/somewhere/else"],
      ["an explicit GH_CONFIG_DIR beats a workspace id", { GH_CONFIG_DIR: "/somewhere/else", HERDR_WORKSPACE_ID: "w9" }, "/somewhere/else"],
      ["an agent workspace", { HERDR_WORKSPACE_ID: "w9" }, `${workersDirectory}/gh`],
      ["a workspace on the leads list", { HERDR_WORKSPACE_ID: "w6" }, `${leadsDirectory}/gh`],
    ];
    for (const [what, environment, config] of cases) assertRouteNamesConfig(run, { what, env: environment, config });
  });
});
