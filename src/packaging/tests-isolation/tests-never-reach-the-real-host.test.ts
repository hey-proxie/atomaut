/**
 * no-token: none -- reads `ui/`'s runner config; nothing here reaches `gh` or `herdr`
 *
 * HEY-74: the UI's runner starts with the two entries the root suite runs. That a run under them never reaches the machine's live host is checked with real runs, in `tests-never-reach-the-real-host.e2e.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { NO_ROOT_CONFIG } from "../../lib/stand-ins/canary-run-fixture.ts";
import type { UiProject } from "./tests-never-reach-the-real-host.types.ts";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const UI = join(REPO, "ui");
const UI_CONFIG_PATH = join(UI, "rstest.config.ts");
const uiModule = existsSync(UI_CONFIG_PATH) ? await import(pathToFileURL(UI_CONFIG_PATH).href) : undefined;
const uiProjects: UiProject[] | undefined = uiModule?.default.projects;
const skipUi = uiProjects === undefined ? "ui/rstest.config.ts is not laid out beside this file" : NO_ROOT_CONFIG;

test("every project of the UI's runner starts with the two entries the root suite runs", { skip: skipUi }, () => {
  const named = (uiProjects ?? []).map(({ name, globalSetup, setupFiles }) => [name, resolve(UI, globalSetup?.[0] ?? ""), resolve(UI, setupFiles?.[0] ?? "")]);
  const wanted = [join(REPO, "src", "test-host/test-host.ts"), join(REPO, "src", "test-host/test-host-setup.ts")];
  assert.deepEqual(named, ["components", "node", "pages"].map((name) => [name, ...wanted]));
});
