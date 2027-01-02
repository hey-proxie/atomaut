import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { forgetActivation } from "../active.ts";
import { hostExposure } from "./host-exposure.ts";

const TAILSCALE = { providers: { exposure: { provider: "tailscale" } } };
const LOCAL = { providers: { exposure: { provider: "local" } } };
const hostText = (tickets: Record<string, unknown>): string => JSON.stringify({ clones: { a: "/src/a" }, tickets });

/**
 * A home with the instance's host file (`<home>/.atomaut/host.json`) and a project host file elsewhere, each holding `tickets` when it is given.
 * @param project the tickets of the project host file, where null writes an empty one
 * @param instance the tickets of the instance host file, where null writes none
 */
function machine(project: Record<string, unknown> | null, instance: Record<string, unknown> | null) {
  const home = temporaryDirectory("host-exposure-");
  const projectFile = join(home, "project", ".agent-org", "host.json");
  mkdirSync(join(home, "project", ".agent-org"), { recursive: true });
  mkdirSync(join(home, ".atomaut"), { recursive: true });
  writeFileSync(projectFile, hostText(project ?? {}));
  if (instance !== null) writeFileSync(join(home, ".atomaut", "host.json"), hostText(instance));
  return { home, env: { ATOMAUT_HOST: projectFile, HOME: home } };
}

/**
 * The ports the exposure resolved for `env` serves the board on, or null for one that serves nothing. Activation is once per process, so each case starts from none.
 * @param environment the environment the exposure resolves from
 * @param home the home directory whose host files it reads
 */
async function portsOf(environment: Record<string, string>, home: string) {
  forgetActivation();
  const exposure = await hostExposure(environment, home);
  return exposure.ports();
}

test("A11-279: a project host file that names no exposure takes the instance's host file's, so the event tunnel resolves tailscale and not local", async () => {
  const { env, home } = machine({}, TAILSCALE);
  assert.deepEqual(await portsOf(env, home), { ui: 9443, terminal: 9444 });
});

test("HEY-672: a project host file with old `gh` keys and no exposure block still takes the instance's tailscale", async () => {
  const { env, home } = machine({}, TAILSCALE);
  writeFileSync(env.ATOMAUT_HOST, JSON.stringify({ clones: { a: "/src/a" }, tickets: {}, gh: { workers: "/gh/workers", leads: "/gh/leads" } }));
  assert.deepEqual(await portsOf(env, home), { ui: 9443, terminal: 9444 });
});

test("A11-279: a project host file that names an exposure keeps it, whatever the instance's says", async () => {
  const { env, home } = machine(LOCAL, TAILSCALE);
  assert.equal(await portsOf(env, home), null, "the project's own `local` is its choice");
  const named = machine(TAILSCALE, LOCAL);
  assert.deepEqual(await portsOf(named.env, named.home), { ui: 9443, terminal: 9444 });
});

test("A11-279: a host that names no exposure in either file, or has no instance host file, resolves local", async () => {
  const neither = machine({}, {});
  assert.equal(await portsOf(neither.env, neither.home), null);
  const alone = machine({}, null);
  assert.equal(await portsOf(alone.env, alone.home), null);
});

test("A11-279: the instance's host file is the one the instance resolves without ATOMAUT_HOST: the path onboard recorded, before <home>/host.json", async () => {
  const { env, home } = machine({}, LOCAL);
  const recorded = join(home, "recorded.json");
  writeFileSync(recorded, hostText(TAILSCALE));
  writeFileSync(join(home, ".atomaut", "host-file"), recorded);
  assert.deepEqual(await portsOf(env, home), { ui: 9443, terminal: 9444 });
});

test("HEY-383: an exposure named only in <home>/host.json is still found when a host:install unit names the project's host file", async () => {
  const { env, home } = machine({}, TAILSCALE);
  const units = join(home, ".config", "systemd", "user");
  mkdirSync(units, { recursive: true });
  writeFileSync(join(units, "acme-work-tick.service"), `[Service]\nEnvironment=ATOMAUT_HOST=${env.ATOMAUT_HOST}\n`);
  assert.deepEqual(await portsOf(env, home), { ui: 9443, terminal: 9444 });
});

test("A11-279: an instance host file that is there and is not valid refuses, naming it, instead of reading as one that names no exposure", async () => {
  const { env, home } = machine({}, TAILSCALE);
  const instanceFile = join(home, ".atomaut", "host.json");
  const rewrite = (text: string): void => {
    writeFileSync(instanceFile, text);
    forgetActivation();
  };
  for (const text of ["{ not json", "[1]", JSON.stringify({ clones: { a: "/src/a" }, tickets: { providers: { exposure: { provider: "nowhere" } } } })]) {
    rewrite(text);
    await assert.rejects(hostExposure(env, home), (error: unknown) => Error.isError(error) && error.message.length > 0, text);
  }
  rewrite("{ not json");
  await assert.rejects(hostExposure(env, home), (error: unknown) => Error.isError(error) && error.message.includes(instanceFile));
});
