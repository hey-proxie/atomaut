// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Nothing here spawns `gh` or reaches the network: every reader is injected, and the real reads are of the tool's own `host/` directory, a fixture project and a two-commit repository built in a temp directory. A checkout that changes under the test, or whose history depth someone else chose, is never read.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import "../host-units-project.ts";
import { testEach } from "../../lib/test-each.ts";
import { wrapperInputsOf } from "../../plugins/host-place.ts";
import { renderWrapper } from "../../../plugins/github/wrapper.ts";
import { SHIPPED_DIR, leadsListText } from "../../host-units/shipped-unit-texts-and-declarations.ts";
import { homeHostConfig } from "../../host/host-config.ts";
import { temporaryDirectory, temporaryDirectoryForFile } from "../../lib/tmp-fixture.ts";

/** The wrapper as it installs, rendered once into a temp directory so that it can be run. */
const WRAPPER = (() => {
  const rendered = join(temporaryDirectoryForFile("gh-wrapper-render-"), "gh");
  writeFileSync(rendered, renderWrapper(wrapperInputsOf(homeHostConfig())) as string, { mode: 0o755 });
  return rendered;
})();
/** The exit status the stub `gh-real` returns, which nothing else here returns, so it can only have come from the stub. */
const STUB_EXIT = 7;
/** The leads list as it installs, rendered from the host declaration's `gh.leadsWorkspaces`. */
const LEADS_LIST_TEXT = leadsListText();

/**
 * The ids on a list file's own lines: not comments, not blanks.
 *
 * @param text the text of the list file
 */
const listedIds = (text: string) => text.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));

/**
 * A stub `gh-real` that prints the config it was started with and leaves a marker, so a reached stub proves the wrapper ran it. A wrapper that exits before the stub prints nothing, which is why a reached stub is the positive control. The list is the rendered one, so the file under review decides the answer.
 *
 * @param options which parts of the fixture to create
 * @param options.workers whether the workers' config is written
 * @param options.leads whether the leads config is written
 * @param options.list whether the leads list file is written
 */
const wrapperHost = ({ workers = true, leads = true, list = true } = {}) => {
  const root = temporaryDirectory("gh-wrapper-2332-");
  const workersDir = join(root, "workers");
  const leadsDir = join(root, "leads");
  const marker = join(root, "reached");
  const stub = join(root, "gh-real");
  writeFileSync(stub, `#!/bin/sh\necho "reached $*" > "${marker}"\necho "CONFIG=<\${GH_CONFIG_DIR-UNSET}>"\nexit ${STUB_EXIT}\n`,
    { mode: 0o755 });
  const writeAccount = (dir: string) => {
    mkdirSync(join(dir, "gh"));
    writeFileSync(join(dir, "gh", "hosts.yml"), "github.com: {}\n");
  };
  for (const [present, dir] of [[workers, workersDir], [leads, leadsDir]] as const) {
    mkdirSync(dir, { recursive: true });
    if (present) writeAccount(dir);
  }
  if (list) writeFileSync(join(leadsDir, "workspaces.txt"), LEADS_LIST_TEXT);
  const run = (env: Record<string, string>, ...args: string[]) => {
    const result = spawnSync("sh", [WRAPPER, ...args], { encoding: "utf8", env: {
      PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, A11Y_WORKERS_DIR: workersDir,
      A11Y_LEADS_DIR: leadsDir, ...env } });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, reached: existsSync(marker),
      reachedWith: existsSync(marker) ? readFileSync(marker, "utf8").trim() : null };
  };
  return { root, workersDir, leadsDir, run };
};
type WrapperRun = ReturnType<ReturnType<typeof wrapperHost>["run"]>;

const inWrapperHost = (options: Parameters<typeof wrapperHost>[0], body: (host: ReturnType<typeof wrapperHost>) => void): void => {
  const host = wrapperHost(options);
  try {
    body(host);
  } finally {
    rmSync(host.root, { recursive: true, force: true });
  }
};

test("#2332: an agent workspace that is NOT on the leads list gets the workers account", () => {
  const { root, workersDir, run } = wrapperHost();
  try {
    const assertWorkersAccount = (id: string) => {
      const result = run({ HERDR_WORKSPACE_ID: id }, "api", "user");
      assert.match(result.stdout, new RegExp(`CONFIG=<${workersDir}/gh>`), `${id} must be routed to the workers account`);
      assert.equal(result.reachedWith, "reached api -i user", "the stub PROVES it ran, with the caller's arguments");
      assert.equal(result.status, STUB_EXIT, "and gh-real's own exit status is the wrapper's");
    };
    for (const id of ["w3", "w9", "wD", "w-unknown"]) assertWorkersAccount(id);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#2332: the three decision-holders get the LEADS account -- an explicit config, never the person's default", () => {
  const { root, leadsDir, run } = wrapperHost();
  try {
    const assertLeadsAccount = (id: string) => {
      const result = run({ HERDR_WORKSPACE_ID: id });
      assert.match(result.stdout, new RegExp(`CONFIG=<${leadsDir}/gh>`), `${id} is on the leads list, so it acts as a11ign-ai-leads`);
      assert.doesNotMatch(result.stdout, /CONFIG=<UNSET>/,
        "UNSET is what the human account looks like from here, and no agent workspace may be it");
      assert.ok(result.reached, "POSITIVE CONTROL: the stub ran, so the config it printed is the one it was started with");
    };
    for (const id of ["w6", "w2", "w5"]) assertLeadsAccount(id);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#2332: an explicit GH_CONFIG_DIR is passed through UNCHANGED, whatever the workspace is", () => {
  const { root, run } = wrapperHost();
  try {
    for (const id of ["w9", "w6"]) {
      const result = run({ HERDR_WORKSPACE_ID: id, GH_CONFIG_DIR: "/somewhere/else" });
      assert.match(result.stdout, /CONFIG=<\/somewhere\/else>/, `${id}: a unit or a spawn that DECLARES its account wins`);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#3642: a shell with NO workspace id and NO GH_CONFIG_DIR is refused, never left alone as the human (it was, until #3642)", () => {
  inWrapperHost({}, ({ run }) => {
    const result = run({});
    assert.equal(result.reached, false, "gh-real never ran, so nothing acted as the human");
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.stdout, /CONFIG=<UNSET>/, "UNSET is the human account from here");
    assert.match(result.stderr, /no workspace id and no GH_CONFIG_DIR/);
  });
});

testEach("#2332: an agent workspace whose account is MISSING refuses and never reaches gh-real", [
  { name: "a non-zero exit", check: (r: WrapperRun) => assert.notEqual(r.status, 0) },
  { name: "the refusal", check: (r: WrapperRun) => assert.match(r.stderr, /must not act as the human account/) },
  { name: "not the human's login", check: (r: WrapperRun) => assert.equal(r.reached, false, "the whole point: it does NOT fall through to the human's login") },
  { name: "no output", check: (r: WrapperRun) => assert.equal(r.stdout, "") },
], (testCase) => {
  const noWorkers = wrapperHost({ workers: false });
  try {
    testCase.check(noWorkers.run({ HERDR_WORKSPACE_ID: "w9" }, "api", "user"));
  } finally { rmSync(noWorkers.root, { recursive: true, force: true }); }
});

test("#2332: a lead whose account is MISSING refuses by name, and each missing account stops only the workspaces that route to it", () => {
  inWrapperHost({ workers: false }, (noWorkers) => {
    inWrapperHost({ leads: false }, (noLeads) => {
      const lead = noLeads.run({ HERDR_WORKSPACE_ID: "w6" }, "api", "user");
      assert.notEqual(lead.status, 0);
      assert.match(lead.stderr, new RegExp(`${noLeads.leadsDir}/gh/hosts\\.yml`), "and names the file that is missing");
      assert.equal(lead.reached, false);
      assert.ok(noWorkers.run({ HERDR_WORKSPACE_ID: "w6" }).reached, "a lead does not need the workers config");
      assert.ok(noLeads.run({ HERDR_WORKSPACE_ID: "w9" }).reached, "a worker does not need the leads config");
    });
  });
});

test("#2332: the list is matched by WHOLE LINE, and a missing list fails toward the workers account", () => {
  inWrapperHost({}, ({ run }) => {
    for (const id of ["w66", "w", "6"]) {
      assert.match(run({ HERDR_WORKSPACE_ID: id }).stdout, /CONFIG=<.*\/workers\/gh>/, `${id} is NOT w6`);
    }
  });
  inWrapperHost({ list: false }, ({ run }) => {
    assert.match(run({ HERDR_WORKSPACE_ID: "w6" }).stdout, /CONFIG=<.*\/workers\/gh>/,
      "no list file means NO lead, so even w6 gets the workers account -- and never the person's");
  });
});

test("#2332: the leads list renders EXACTLY the declared decision-holders, each with its role, and no exception", () => {
  const text = LEADS_LIST_TEXT;
  assert.deepEqual(listedIds(text), ["w6", "w2", "w5"], "every declared workspace, in the order declared, and no other");
  for (const [id, role] of [["w6", "ceo"], ["w2", "product-manager"], ["w5", "orchestrator"]]) {
    assert.match(text, new RegExp(`^# ${id} ${role}\\n${id}$`, "m"), `${id} carries its role on the line above it`);
  }
  assert.doesNotMatch(text, /TEMPORARY/i,
    "there is no exception any more (#2333): nothing on this list is waiting to be removed");
  assert.ok(!existsSync(join(SHIPPED_DIR, "gh-human-account-workspaces.txt")), "and the human list is gone from the tree");
});
