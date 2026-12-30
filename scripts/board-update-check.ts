/**
 * It needs `pnpm ui:build` first, since the install stand-in copies the page from `ui/dist`.
 * Nothing here touches a real instance, key, port, systemd unit or herdr.
 */

import type { ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync,writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Page } from "playwright-core";
import { chromium } from "playwright-core";

import type { Running } from "./board-update-check.types.ts";
import { applyUpdate } from "./board-update-check/apply-update.ts";
import { waitForInstance } from "./board-update-check/board-answers.ts";
import { breakingUpdate } from "./board-update-check/breaking-update.ts";
import { checks,expectThat } from "./board-update-check/expectations.ts";
import { installFirst } from "./board-update-check/first-install.ts";
import { normalUpdate } from "./board-update-check/normal-update.ts";
import { makeRemote } from "./board-update-check/remote.ts";
import type { Release } from "./board-update-check/remote.types.ts";
import { openRuns, textOf } from "./board-update-check/runs-page.ts";
import type { Layout } from "./board-update-check-run.ts";
import { freePort, layoutOf,startServices, stopServices } from "./board-update-check-run.ts";
import type { ServicePorts } from "./board-update-check-run.types.ts";

async function main(layout: Layout): Promise<void> {
  const release = makeRemote(layout);
  const ports = { port: await freePort(), uiPort: await freePort() };
  const pane = installAndStart(layout, ports);
  const browser = await chromium.launch({ headless: true });
  await checkThenShutDown({ layout, browser, pane }, ports.uiPort, release);
}

function installAndStart(layout: Layout, ports: ServicePorts): ChildProcess {
  writeFileSync(layout.ports, JSON.stringify(ports));
  const pane = installFirst(layout, ports);
  startServices(layout);
  return pane;
}

async function checkThenShutDown(running: Running, uiPort: number, release: Release): Promise<void> {
  try {
    await waitForInstance(running.layout, "v0.273.0");
    await checkUpdates(running, await openRuns(running.browser, running.layout, uiPort), release);
  } finally {
    await shutDown(running);
  }
}

async function checkUpdates({ layout, pane }: Running, page: Page, release: Release): Promise<void> {
  expectThat("the Runs page shows the run, no card, and the pill says Connected", [await page.locator(".updating-card").count(), await textOf(page, ".pill")], ([cards, pill]) => cards === 0 && pill === "Connected");
  await normalUpdate(layout, page, release);
  await breakingUpdate({ layout, page, pane, release });
}

async function shutDown({ layout, browser, pane }: Running): Promise<void> {
  await browser.close();
  pane.kill("SIGTERM");
  stopServices(layout);
}

function sayUpdateLog(directory: string): void {
  if (existsSync(join(directory, "update.log"))) process.stdout.write(`the update's own log:\n${readFileSync(join(directory, "update.log"), "utf8")}`);
}

if (process.argv[2] === "--update") {
  applyUpdate(layoutOf(process.argv[3]), Number(process.argv[4]));
} else {
  const directory = mkdtempSync(join(tmpdir(), "agent-org-update-check-"));
  try {
    await main(layoutOf(directory));
  } catch (error) {
    process.stderr.write(`${checks.join("\n")}\nFAIL: ${Error.isError(error) ? error.message : String(error)}\n`);
    process.exitCode = 1;
  } finally {
    sayUpdateLog(directory);
    rmSync(directory, { recursive: true, force: true });
  }
}
