// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Nothing here spawns `gh` or reaches the network: every reader is injected, and the real reads are of the tool's own `host/` directory, a fixture project and a two-commit repository built in a temp directory. A checkout that changes under the test, or whose history depth someone else chose, is never read.
 * `w` is inside the list's `w6`: a match that was not of the whole line would find it.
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
import { homeHostConfig } from "../../host/host-config.ts";
import { temporaryDirectory, temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { oncePerInput } from "../../lib/git/once-per-input.test.support.ts";
import { LEADS_LIST_TEXT } from "./gh-wrapper-routing.test.support.ts";

/** The wrapper as it installs, rendered once into a temp directory so that it can be run. */
const WRAPPER = (() => {
  const rendered = join(temporaryDirectoryForFile("gh-wrapper-render-"), "gh");
  const wrapperInputs = wrapperInputsOf(homeHostConfig());
  writeFileSync(rendered, renderWrapper(wrapperInputs) as string, { mode: 0o755 });
  return rendered;
})();

/** The exit status the stub `gh-real` returns, which nothing else here returns, so it can only have come from the stub. */
const STUB_EXIT = 7;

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
  const workersDirectory = join(root, "workers");
  const leadsDirectory = join(root, "leads");
  const marker = join(root, "reached");
  const stub = join(root, "gh-real");
  writeFileSync(stub, `#!/bin/sh\necho "reached $*" > "${marker}"\necho "CONFIG=<\${GH_CONFIG_DIR-UNSET}>"\nexit ${STUB_EXIT}\n`,
    { mode: 0o755 });
  const writeAccount = (directory: string) => {
    mkdirSync(join(directory, "gh"));
    writeFileSync(join(directory, "gh", "hosts.yml"), "github.com: {}\n");
  };
  for (const [present, directory] of [[workers, workersDirectory], [leads, leadsDirectory]] as const) {
    mkdirSync(directory, { recursive: true });
    if (present) writeAccount(directory);
  }
  if (list) writeFileSync(join(leadsDirectory, "workspaces.txt"), LEADS_LIST_TEXT);
  const run = (environment: Record<string, string>, ...commandArguments: string[]) => {
    const result = spawnSync("sh", [WRAPPER, ...commandArguments], { encoding: "utf8", env: {
      PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, A11Y_WORKERS_DIR: workersDirectory,
      A11Y_LEADS_DIR: leadsDirectory, ...environment } });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, reached: existsSync(marker),
      reachedWith: existsSync(marker) ? readFileSync(marker, "utf8").trim() : null };
  };
  return { root, workersDirectory, leadsDirectory, run };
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
  inWrapperHost({}, ({ workersDirectory, run }) => {
    const result = run({ HERDR_WORKSPACE_ID: "w9" }, "api", "user");
    assert.match(result.stdout, new RegExp(`CONFIG=<${workersDirectory}/gh>`), "w9 must be routed to the workers account");
    assert.equal(result.reachedWith, "reached api -i user", "the stub PROVES it ran, with the caller's arguments");
    assert.equal(result.status, STUB_EXIT, "and gh-real's own exit status is the wrapper's");
  });
});

test("#2332: the three decision-holders get the LEADS account -- an explicit config, never the person's default", () => {
  inWrapperHost({}, ({ leadsDirectory, run }) => {
    const assertLeadsAccount = (id: string) => {
      const result = run({ HERDR_WORKSPACE_ID: id });
      assert.match(result.stdout, new RegExp(`CONFIG=<${leadsDirectory}/gh>`), `${id} is on the leads list, so it acts as a11ign-ai-leads`);
      assert.doesNotMatch(result.stdout, /CONFIG=<UNSET>/,
        "UNSET is what the human account looks like from here, and no agent workspace may be it");
      assert.ok(result.reached, "POSITIVE CONTROL: the stub ran, so the config it printed is the one it was started with");
    };
    for (const id of ["w6", "w2", "w5"]) assertLeadsAccount(id);
  });
});

test("#2332: an explicit GH_CONFIG_DIR is passed through UNCHANGED, whatever the workspace is", () => {
  inWrapperHost({}, ({ run }) => {
    const result = run({ HERDR_WORKSPACE_ID: "w6", GH_CONFIG_DIR: "/somewhere/else" });
    assert.match(result.stdout, /CONFIG=<\/somewhere\/else>/, "w6, on the leads list: a unit or a spawn that DECLARES its account wins");
  });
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

/** The one call of a workspace whose workers account is missing, which four cases read. */
const callWithNoWorkers = oncePerInput(() => wrapperHost({ workers: false }).run({ HERDR_WORKSPACE_ID: "w9" }, "api", "user"));

testEach("#2332: an agent workspace whose account is MISSING refuses and never reaches gh-real", [
  { name: "a non-zero exit", check: (r: WrapperRun) => assert.notEqual(r.status, 0) },
  { name: "the refusal", check: (r: WrapperRun) => assert.match(r.stderr, /must not act as the human account/) },
  { name: "not the human's login", check: (r: WrapperRun) => assert.equal(r.reached, false, "the whole point: it does NOT fall through to the human's login") },
  { name: "no output", check: (r: WrapperRun) => assert.equal(r.stdout, "") },
], (testCase) => testCase.check(callWithNoWorkers()));

test("#2332: a lead whose account is MISSING refuses by name, and each missing account stops only the workspaces that route to it", () => {
  inWrapperHost({ workers: false }, (noWorkers) => {
    inWrapperHost({ leads: false }, (noLeads) => {
      const lead = noLeads.run({ HERDR_WORKSPACE_ID: "w6" }, "api", "user");
      assert.notEqual(lead.status, 0);
      assert.match(lead.stderr, new RegExp(String.raw`${noLeads.leadsDirectory}/gh/hosts\.yml`), "and names the file that is missing");
      assert.equal(lead.reached, false);
      assert.ok(noWorkers.run({ HERDR_WORKSPACE_ID: "w6" }).reached, "a lead does not need the workers config");
      assert.ok(noLeads.run({ HERDR_WORKSPACE_ID: "w9" }).reached, "a worker does not need the leads config");
    });
  });
});

test("#2332: the list is matched by WHOLE LINE, and a missing list fails toward the workers account", () => {
  inWrapperHost({}, ({ run }) => {
    assert.match(run({ HERDR_WORKSPACE_ID: "w" }).stdout, /CONFIG=<.*\/workers\/gh>/, "w is NOT w6");
  });
  inWrapperHost({ list: false }, ({ run }) => {
    assert.match(run({ HERDR_WORKSPACE_ID: "w6" }).stdout, /CONFIG=<.*\/workers\/gh>/,
      "no list file means NO lead, so even w6 gets the workers account -- and never the person's");
  });
});
