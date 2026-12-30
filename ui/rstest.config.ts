/** The `pages` project drives the built site, so it refuses to start before `pnpm ui:build`. */
import { fileURLToPath } from "node:url";

import { defineToolchainConfig } from "@hey-proxie/toolchain/rstest-config";

import { budgetWorkers } from "../scripts/check-changed/test-workers.ts";
import { leaseSuiteRun } from "../src/suite-slots/leased-start.ts";
import { holdSuiteSlot } from "../src/suite-slots/suite-slot-hold-program.ts";
import { runLimitReporters } from "./test/run-limit/run-limit.ts";

const root = fileURLToPath(new URL("./", import.meta.url));

/** What the toolchain sets for every test and a project does not inherit. */
const project ={ root, globals: true, testTimeout: 30_000, hookTimeout: 60_000 };

const hostSetup = fileURLToPath(new URL("../src/test-host/test-host-setup.ts", import.meta.url));
/** No run sees the machine's live host, so every project gets both entries: the global setup and the setup file. */
const hosted ={ ...project, globalSetup: [fileURLToPath(new URL("../src/test-host/test-host.ts", import.meta.url))], setupFiles: [hostSetup] };

await leaseSuiteRun();
await holdSuiteSlot({ label: `rstest (${root})` });

const shared = defineToolchainConfig({ root, include: ["src/**/*.test.{ts,tsx}", "dev/**/*.test.ts", "test/**/*.test.ts"] });

/** rstest does not hand a root config's plugins to its `projects`, and without the toolchain's the verdict of an ended run names only the unfinished files that had started (HEY-577). */
const inProject = { ...hosted, plugins: shared.plugins };

const workers = budgetWorkers();
const pool = typeof shared.pool === "string" ? { type: shared.pool } : shared.pool;

export default {
  ...shared,
  ...(workers !== null && { pool: { ...pool, maxWorkers: workers } }),
  reporters: [...[shared.reporters ?? []].flat(), ...runLimitReporters(process.env)],
  projects: [
    { name: "components", ...inProject, include: ["src/**/*.test.{ts,tsx}"], setupFiles: [hostSetup, "./test/clear-tab-storage.ts"], testEnvironment: "happy-dom", tools: { swc: { jsc: { transform: { react: { runtime: "automatic" } } } } } },
    { name: "node", ...inProject, include: ["dev/**/*.test.ts", "test/**/*.test.ts"], exclude: ["test/**/*.page.test.ts"], testEnvironment: "node" },
    { name: "pages", ...inProject, include: ["test/**/*.page.test.ts"], testEnvironment: "node" },
  ],
};
