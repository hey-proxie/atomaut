// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads and writes host files in a temporary directory; no program is started and nothing reaches `gh` or a network
/**
 * HEY-374: A HOST FILE THAT DECLARES NOTHING (`schema`, `home`, `clones`) IS A HOST WITH NO PROJECT. Its `listener` service was started again every ten seconds, because
 * resolving the project refused as the program loaded. `messaging:listen` and `messaging:watch` now say OFF and exit 0 there, and on a ticket-only host with no messaging.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveHomeProject, TICKET_ONLY_CHECKOUT } from "../project/project-config.ts";
import { hasBareShape } from "../ticket-mode/settings/ticket-only-shape.ts";
import { startExitCode } from "../ticket-mode/server/start-exit.ts";
import { readTicketSettings } from "../ticket-mode/settings/host-file-reading.ts";
import { attempt } from "../lib/attempt.ts";
import { main as listen } from "./listen-program.ts";
import { main as watch } from "./watch-program.ts";
import type { HostFile } from "./bare-host.types.ts";

const scratch = mkdtempSync(join(tmpdir(), "bare-host-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const BARE = { schema: 1, home: "/home/a", clones: {} };
const TICKET_ONLY = { clones: { app: "/tmp/app" }, tickets: { port: 4899 } };

async function run(program: typeof listen | typeof watch, host: unknown) {
  const { path, home } = hostFile(host);
  const out: string[] = [];
  const error: string[] = [];
  const environment = { ATOMAUT_HOST: path };
  const status = await program({ root: resolveHomeProject({ env: environment }).checkout, home, env: environment, out: (line) => { out.push(line); }, err: (line) => { error.push(line); } });
  return { status, out, err: error, path };
}

const casesMade = { count: 0 };
function hostFile(host: unknown): HostFile {
  const home = join(scratch, `case-${casesMade.count++}`);
  mkdirSync(home);
  const path = join(home, "host.json");
  writeFileSync(path, JSON.stringify(host));
  return { path, home };
}

test("a bare host file resolves to the blank checkout, with an absent or an empty projects list", () => {
  for (const host of [BARE, { ...BARE, projects: [] }, { clones: { app: "/tmp/app" } }]) {
    assert.equal(resolveHomeProject({ env: { ATOMAUT_HOST: hostFile(host).path } }).checkout, TICKET_ONLY_CHECKOUT);
  }
});

test("a file with projects and no primary, an empty object and a file with no clones are not bare, and still refuse", () => {
  for (const host of [{ clones: {}, projects: [{ id: "app", checkout: "/tmp/app" }] }, {}, { schema: 1, home: "/home/a" }]) {
    assert.equal(hasBareShape(host), false);
    assert.throws(() => resolveHomeProject({ env: { ATOMAUT_HOST: hostFile(host).path } }), /`primary` REFUSED/);
  }
});

for (const [name, host] of [["a bare host", BARE], ["a ticket-only host with no messaging", TICKET_ONLY]] as const) {
  test(`messaging:listen on ${name} prints one OFF line and exits 0`, async () => {
    const result = await run(listen, host);
    assert.equal(result.status, 0, result.err.join("\n"));
    assert.equal(result.out.length, 1);
    assert.ok(result.out[0]!.startsWith(`messaging: OFF (no messaging is set in ${result.path}); nothing to listen for.`), result.out[0]);
    assert.deepEqual(result.err, []);
  });

  test(`messaging:watch on ${name} prints one OFF line and exits 0`, async () => {
    const result = await run(watch, host);
    assert.equal(result.status, 0, result.err.join("\n"));
    assert.deepEqual(result.out, [`messaging: OFF (no messaging is set in ${result.path}); nothing to watch`]);
  });
}

test("messaging:watch stays silent on a ticket-only host that sets messaging: its timer would repeat the line", async () => {
  const result = await run(watch, { ...TICKET_ONLY, tickets: { messaging: { provider: "voice" } } });
  assert.equal(result.status, 0);
  assert.deepEqual([...result.out, ...result.err], []);
});

test("the instance's and the ui's refusal of a bare host with no clones is exit 2, which launchd does not restart", () => {
  const { path } = hostFile(BARE);
  const read = attempt(() => readTicketSettings({ ATOMAUT_HOST: path }));
  assert.ok(!read.ok, "expected the settings reader to refuse a bare host with no clones");
  assert.equal(startExitCode(read.error), 2);
});
