import assert from "node:assert/strict";
import { test } from "node:test";

import { onboard, onboardServices, startServices } from "../onboard.ts";
import { PLAYWRIGHT_CLI } from "../programs/chromium.ts";
import type { ChromiumReport } from "../programs/chromium.types.ts";
import { ServiceRefusalError } from "../service.ts";
import { BROWSERS_READY, hostOf, KEY, onboardWorld, options } from "./onboard-world-fixture.ts";

const LACKING: ChromiumReport = {
  builds: [BROWSERS_READY.builds[0], { build: "chromium-headless-shell", binary: "/cache/shell", missing: ["libatk-1.0.so.0"] }],
  unchecked: null,
};

/** A systemd unit named `name`, started, with no address to say. */
const unitNamed = (name: string) => ({ manager: "systemd" as const, id: name, path: name, text: "", log: null, companion: null, interval: false, address: null });

/** A systemd unit named `name` on the tailnet, with the address it is served at. */
const servedNamed = (name: string) => ({ manager: "systemd" as const, id: `atomaut-${name}.service`, path: name, text: "", log: null, companion: null, interval: false, address: "https://agents.tail1234.ts.net:9443/" });

test("onboard installs the browsers as the person, and sets tickets.capture where both builds start", async () => {
  const { deps: onboardDependencies, home, repo, stored, ran } = onboardWorld();
  stored.set("keychain:agent-org-linear", KEY);
  await onboard(options({ repos: [`netbox=${repo}`], keychain: "agent-org-linear", start: false }), onboardDependencies);
  assert.ok(ran.includes(`node ${PLAYWRIGHT_CLI} install chromium`), "the browsers are installed without root");
  assert.equal(hostOf(home).tickets.capture, true);
});

test("onboard keeps tickets.capture out, and says the command, when a library is missing and sudo needs a password", async () => {
  const { deps: onboardDependencies, home, repo, stored, ran, printed } = onboardWorld({ chromium: () => LACKING }, [], (file) => (file === "sudo" ? { status: 1, stdout: "", stderr: "a password is required" } : undefined));
  stored.set("keychain:agent-org-linear", KEY);
  await onboard(options({ repos: [`netbox=${repo}`], keychain: "agent-org-linear", start: false }), onboardDependencies);
  assert.equal(hostOf(home).tickets.capture, undefined);
  assert.equal(ran.some((line) => line.includes("install-deps")), false, "no library install is attempted without root or sudo -n");
  assert.ok(printed.some((line) => line.includes(`install-deps chromium`) && line.includes("libatk-1.0.so.0")), "the command that installs the library is said");
});

test("onboard installs a missing library through sudo -n when sudo needs no password, then checks again", async () => {
  let checks = 0;
  const { deps: onboardDependencies, home, repo, stored, ran } = onboardWorld({ chromium: () => (checks++ === 0 ? LACKING : BROWSERS_READY) });
  stored.set("keychain:agent-org-linear", KEY);
  await onboard(options({ repos: [`netbox=${repo}`], keychain: "agent-org-linear", start: false }), onboardDependencies);
  assert.ok(ran.includes(`sudo -n node ${PLAYWRIGHT_CLI} install-deps chromium`));
  assert.equal(hostOf(home).tickets.capture, true, "both builds start after the install, so capture is set");
});

test("onboard installs a missing library without sudo when it runs as root", async () => {
  let checks = 0;
  const { deps: onboardDependencies, repo, stored, ran } = onboardWorld({ chromium: () => (checks++ === 0 ? LACKING : BROWSERS_READY), isRoot: () => true });
  stored.set("keychain:agent-org-linear", KEY);
  await onboard(options({ repos: [`netbox=${repo}`], keychain: "agent-org-linear", start: false }), onboardDependencies);
  assert.ok(ran.includes(`node ${PLAYWRIGHT_CLI} install-deps chromium`));
  assert.equal(ran.some((line) => line.startsWith("sudo ")), false);
});

test("onboard's start starts the instance and the ui service, in that order", async () => {
  const started: string[] = [];
  const lines = await startServices(["instance", "ui"], async (name) => {
    started.push(name);
    return { manager: "systemd", id: `atomaut-${name}.service`, path: `/u/atomaut-${name}.service`, text: "", log: null, companion: null, interval: false, address: null };
  });
  assert.deepEqual(started, ["instance", "ui"]);
  assert.equal(lines, "started the instance service (systemd atomaut-instance.service)\nstarted the ui service (systemd atomaut-ui.service)");
});

test("onboard starts the terminal only once it is set up and auto-update unless opted out; a refused optional service is said, a refused instance fails", async () => {
  assert.deepEqual(onboardServices({ terminal: true, autoUpdate: true }), ["herdr", "instance", "ui", "terminal", "auto-update", "watchdog"], "herdr first: the instance and the terminal start after it");
  assert.deepEqual(onboardServices({ terminal: false, autoUpdate: false }), ["herdr", "instance", "ui", "watchdog"]);
  const lines = await startServices(["instance", "terminal"], async (name) => {
    if (name === "terminal") throw new ServiceRefusalError("no bun");
    return unitNamed(name);
  });
  assert.equal(lines, "started the instance service (systemd instance)\ndid not start the terminal service: no bun");
  await assert.rejects(startServices(["instance"], async () => { throw new ServiceRefusalError("port in use"); }), /port in use/);
  const moved = await startServices(["herdr", "instance"], async (name) => {
    if (name === "herdr") throw new ServiceRefusalError("the herdr server for session tickets runs outside atomaut-herdr.service. Run `atomaut start herdr --move` at a quiet moment");
    return unitNamed(name);
  });
  assert.equal(moved, "did not start the herdr service: the herdr server for session tickets runs outside atomaut-herdr.service. Run `atomaut start herdr --move` at a quiet moment\nstarted the instance service (systemd instance)",
    "a herdr server outside its unit is said, with the move, and onboard goes on: it never starts a second server beside it");
});

test("a service on the tailnet is said with its address when it starts, and a page the exposure refuses fails onboard", async () => {
  assert.equal(await startServices(["ui"], async (name) => servedNamed(name)), "started the ui service (systemd atomaut-ui.service), served at https://agents.tail1234.ts.net:9443/");
  await assert.rejects(startServices(["instance", "ui"], async (name) => {
    if (name === "ui") throw new ServiceRefusalError("the ui service started on 127.0.0.1, but the exposure does not reach it: refused", "out-of-reach");
    return { ...servedNamed(name), address: null };
  }), /the exposure does not reach it/);
});

test("a terminal the exposure does not reach is said as running on loopback, not as not started", async () => {
  const lines = await startServices(["instance", "terminal"], async (name) => {
    if (name === "terminal") throw new ServiceRefusalError("the terminal service started on 127.0.0.1, but the exposure does not reach it: refused", "out-of-reach");
    return { manager: "systemd" as const, id: "atomaut-instance.service", path: name, text: "", log: null, companion: null, interval: false, address: null };
  });
  assert.equal(lines, "started the instance service (systemd atomaut-instance.service)\nthe terminal service started on 127.0.0.1, but the exposure does not reach it: refused");
});

test("--no-start: onboard writes the host file and starts no service", async () => {
  const { deps: onboardDependencies, repo, started, stored } = onboardWorld();
  stored.set("keychain:agent-org-linear", KEY);
  await onboard(options({ repos: [repo], start: false }), onboardDependencies);
  assert.deepEqual(started, []);
});
