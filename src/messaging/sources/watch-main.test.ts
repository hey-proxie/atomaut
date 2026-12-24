// @ts-check
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";

import { createFakeProvider } from "../providers/fake-provider.ts";
import { readLedgerLines } from "../ledger/ledger.ts";
import { defaultLedgerPath } from "../ledger/state.ts";
import { main } from "../watch/watch.ts";
import { REPO, goodReads, readOnlyFixture } from "./requests-fixture.ts";

const scratch = mkdtempSync(join(tmpdir(), "messaging-watch-main-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

describe("main", () => {
  function checkout(projectJson: unknown): { root: string; home: string; } {
    const root = mkdtempSync(join(scratch, "root-"));
    mkdirSync(join(root, ".agent-org"));
    writeFileSync(join(root, ".agent-org", "project.json"), JSON.stringify(projectJson));
    return { root, home: mkdtempSync(join(scratch, "home-")) };
  }
  const ON = { tracker: [{ key: "", repo: REPO }], messaging: { provider: "telegram", tokenFile: "~/.config/agent-org/telegram-token", chairmanFile: "~/.config/agent-org/telegram-chairman" } };
  const ON_WITH_SUMMARY = { ...ON, messaging: { ...ON.messaging, summary: {} } };
  const quiet = (): { out: string[]; err: string[]; } => ({ out: [], err: [] });

  test("no `messaging` key is SILENT and constructs nothing: no reader, no provider, no ledger directory", async () => {
    const { root, home } = checkout({ tracker: [{ key: "", repo: REPO }] });
    const trap = new Proxy({}, { get() { throw new Error("a reader was touched"); } });
    const sink = quiet();
    const code = await main({ root, home, env: {}, github: trap, providers: { telegram: () => { throw new Error("a provider was built"); } }, out: (line) => sink.out.push(line), err: (line) => sink.err.push(line) });
    assert.equal(code, 0);
    assert.deepEqual(sink, { out: [], err: [] });
    assert.throws(() => readFileSync(defaultLedgerPath(home)), /ENOENT/);
  });

  test("on, with a provider and a declared summary, it sends through the ledger under the home and exits 0", async () => {
    const { root, home } = checkout(ON_WITH_SUMMARY);
    const provider = createFakeProvider({ capabilities: { edit: false, pin: false } });
    const sink = quiet();
    const code = await main({ root, home, env: { GH_CONFIG_DIR: "/x/gh" }, github: readOnlyFixture(goodReads()).github, providers: { telegram: () => provider },
      now: () => Date.parse("2026-10-02T09:00:00Z"), out: (line) => sink.out.push(line), err: (line) => sink.err.push(line) });
    assert.equal(code, 0, sink.err.join("\n"));
    assert.equal(provider.sent.length, 1);
    assert.equal(readLedgerLines(defaultLedgerPath(home)).length, 1);
    assert.deepEqual(sink.out, ["summary:2026-10-02: sent"]);
  });

  test("with no account declared it refuses to start (#1967): a person's credentials are never the fallback", async () => {
    const { root, home } = checkout(ON);
    const sink = quiet();
    const code = await main({ root, home, env: {}, providers: { telegram: () => createFakeProvider({ capabilities: { edit: false, pin: false } }) }, out: (line) => sink.out.push(line), err: (line) => sink.err.push(line) });
    assert.equal(code, 2);
    assert.match(sink.err.join("\n"), /no GitHub account is declared/);
    assert.equal(await main({ root, home, env: { HERDR_WORKSPACE_ID: "w9" }, github: readOnlyFixture(goodReads()).github, providers: { telegram: () => createFakeProvider({ capabilities: { edit: false, pin: false } }) },
      now: () => Date.parse("2026-10-02T09:00:00Z"), out: () => {}, err: () => {} }), 0, "POSITIVE CONTROL: an agent workspace's routed account is a declared one");
  });

  test("a provider this program cannot build is named, and exits 1 (what the service template promised host:check would show)", async () => {
    const { root, home } = checkout(ON);
    const sink = quiet();
    const code = await main({ root, home, env: { GH_CONFIG_DIR: "/x/gh" }, github: readOnlyFixture(goodReads()).github, providers: {}, out: () => {}, err: (line) => sink.err.push(line) });
    assert.equal(code, 1);
    assert.match(sink.err.join("\n"), /no implementation of it yet \(row 3/);
  });

  test("a malformed `messaging` key is a named refusal (exit 2), never a silent off", async () => {
    const { root, home } = checkout({ ...ON, messaging: { provider: "telegram" } });
    const sink = quiet();
    assert.equal(await main({ root, home, env: { GH_CONFIG_DIR: "/x/gh" }, out: () => {}, err: (line) => sink.err.push(line) }), 2);
    assert.match(sink.err.join("\n"), /messaging/);
  });

  test("a source that fails exits 1 so the unit shows failed", async () => {
    const { root, home } = checkout({ ...ON, messaging: { ...ON.messaging, milestones: "missing-milestones.json" } });
    const code = await main({ root, home, env: { GH_CONFIG_DIR: "/x/gh" }, github: readOnlyFixture(goodReads()).github, providers: { telegram: () => createFakeProvider({ capabilities: { edit: false, pin: false } }) },
      now: () => Date.parse("2026-10-02T09:00:00Z"), out: () => {}, err: () => {} });
    assert.equal(code, 1);
    const { root: declaresNone, home: itsHome } = checkout(ON);
    assert.equal(await main({ root: declaresNone, home: itsHome, env: { GH_CONFIG_DIR: "/x/gh" }, github: readOnlyFixture(goodReads()).github, providers: { telegram: () => createFakeProvider({ capabilities: { edit: false, pin: false } }) },
      now: () => Date.parse("2026-10-02T09:00:00Z"), out: () => {}, err: () => {} }), 0, "POSITIVE CONTROL: with no milestones file declared nothing fails");
  });

  test("a failed send exits 1 so the unit shows failed", async () => {
    const { root, home } = checkout(ON_WITH_SUMMARY);
    const provider = createFakeProvider({ capabilities: { edit: false, pin: false } });
    provider.failNext(new Error("telegram is down"));
    const code = await main({ root, home, env: { GH_CONFIG_DIR: "/x/gh" }, github: readOnlyFixture(goodReads()).github, providers: { telegram: () => provider },
      now: () => Date.parse("2026-10-02T09:00:00Z"), out: () => {}, err: () => {} });
    assert.equal(code, 1);
  });
});
