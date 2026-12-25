// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN here against a stub `gh-real` the test writes (`A11Y_GH_REAL`), and `defaultGh` against the fake code host; no real `gh` starts and nothing reaches the network or any account's config.
/**
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PR_OPEN_ENV } from "./pr-open.ts";
import { temporaryDirectory, temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";

/** The status the stub exits with: nothing else here returns it, so it can only have come from the stub. */
const STUB_EXIT = 7;

/**
 * The wrapper refuses `gh pr create` unless `A11Y_PR_OPEN` is set, which `pr:open` sets on its own `gh` child: a raw create skips the session label, the `Acceptance:`/`Closes` check and the Region check.
 */
const WRAPPER_TEXT = readFileSync(fileURLToPath(new URL("../../plugins/github/wrapper/gh", import.meta.url)), "utf8");

const WRAPPER = (() => {
  const rendered = join(temporaryDirectoryForFile("pr-open-only-creates-render-"), "gh");
  writeFileSync(rendered, WRAPPER_TEXT.replaceAll(/@@([A-Za-z0-9]+)@@/g, "/nonexistent/$1"), { mode: 0o755 });
  return rendered;
})();

function inHost(check: (sandbox: ReturnType<typeof host>) => void): void {
  const sandbox = host();
  try {
    check(sandbox);
  } finally { rmSync(sandbox.root, { recursive: true, force: true }); }
}

/** A host whose `gh-real` leaves `reached` behind and exits `STUB_EXIT`. */
const host = () => {
  const root = temporaryDirectory("pr-open-only-creates-4397-");
  const config = join(root, "cfg");
  mkdirSync(config);
  writeFileSync(join(config, "hosts.yml"), "github.com:\n    user: a11ign-ai-workers\n    oauth_token: not-a-token\n");
  const reached = join(root, "reached");
  const stub = join(root, "gh-real");
  writeFileSync(stub, ["#!/bin/sh", `echo "$*" > "${reached}"`, `exit ${STUB_EXIT}`, ""].join("\n"), { mode: 0o755 });
  const ledger = join(config, "gh-calls.tsv");
  const run = (extra: Record<string, string>, ...commandArguments: string[]) => {
    const environment = { PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, GH_CONFIG_DIR: config, HERDR_WORKSPACE_ID: "w9", A11Y_GH_READ_CACHE: "off", ...extra };
    const spawned = spawnSync("sh", [WRAPPER, ...commandArguments], { encoding: "utf8", env: environment, input: "" });
    return { status: spawned.status, stderr: spawned.stderr, reached: existsSync(reached) ? readFileSync(reached, "utf8").trim() : null };
  };
  return { root, run, ledgerExists: () => existsSync(ledger) };
};

test("#4397: `gh pr create` without A11Y_PR_OPEN exits non-zero, names `pnpm run pr:open`, and never reaches gh-real or the ledger", () => {
  inHost((sandbox) => {
    const outcome = sandbox.run({}, "pr", "create", "--title", "x");
    assert.equal(outcome.status, 1);
    assert.match(outcome.stderr, /pnpm run pr:open/);
    assert.equal(outcome.reached, null, "gh-real must not have run");
    assert.equal(sandbox.ledgerExists(), false, "a refusal writes no ledger line");
  });
});

test("#4397: POSITIVE CONTROL -- the same call WITH A11Y_PR_OPEN reaches gh-real and returns its status", () => {
  inHost((sandbox) => {
    const outcome = sandbox.run({ [PR_OPEN_ENV]: "1" }, "pr", "create", "--title", "x");
    assert.equal(outcome.status, STUB_EXIT, "the stub's own status came back");
    assert.equal(outcome.reached, "pr create --title x");
  });
});

test("#4397: an empty A11Y_PR_OPEN is absent, and the refusal holds for another repository (-R) too", () => {
  inHost((sandbox) => {
    const outcome = sandbox.run({ [PR_OPEN_ENV]: "" }, "pr", "create", "-R", "a11ign/agent-org");
    assert.equal(outcome.status, 1);
    assert.equal(outcome.reached, null);
  });
});

test("#4397: `pr list`, `pr view`, `pr edit` and `pr merge` are untouched without the variable", () => {
  for (const verb of ["list", "view", "edit", "merge"]) {
    inHost((sandbox) => {
      const outcome = sandbox.run({}, "pr", verb, "12");
      assert.equal(outcome.status, STUB_EXIT, `pr ${verb} must reach gh-real`);
      assert.equal(outcome.reached, `pr ${verb} 12`);
    });
  }
});

test("A11-75: a ticket-mode worker (ATOMAUT_TICKET set) may `gh pr create`: its own ticket hook decides, and the create reaches gh-real", () => {
  inHost((sandbox) => {
    const outcome = sandbox.run({ ATOMAUT_TICKET: "A11-31" }, "pr", "create", "--title", "x");
    assert.equal(outcome.status, STUB_EXIT, "the stub's own status came back");
    assert.equal(outcome.reached, "pr create --title x");
  });
});

test("A11-75: an EMPTY ATOMAUT_TICKET is absent, so an org workspace is still refused", () => {
  inHost((sandbox) => {
    const outcome = sandbox.run({ ATOMAUT_TICKET: "" }, "pr", "create", "--title", "x");
    assert.equal(outcome.status, 1);
    assert.match(outcome.stderr, /pnpm run pr:open/);
    assert.equal(outcome.reached, null);
  });
});
