import { fileURLToPath } from "node:url";
import { defineToolchainConfig } from "@hey-proxie/toolchain/rstest-config";
import { holdSuiteSlot } from "../src/suite-slot-hold.ts";
import { runLimitReporters } from "./test/run-limit/run-limit.ts";

const root = fileURLToPath(new URL("./", import.meta.url));

// The toolchain's shared config (ADR 0043) is the base, run from `ui/`. Three projects share it, each with its own files and environment:
//   components: the React islands, in a DOM (happy-dom);
//   node:       the dev proxy, the config and the harness's own checks;
//   pages:      the built site driven in Chromium (`*.page.test.ts`), which refuses to start before `pnpm ui:build`.
// What the toolchain sets for every test and a project does not inherit.
const project = { root, globals: true, testTimeout: 30_000, hookTimeout: 60_000 };

/** NO RUN SEES THE MACHINE'S LIVE HOST (HEY-74): the root suite's two entries, in every project. `../src/test-host.ts` says why. */
const hostSetup = fileURLToPath(new URL("../src/test-host-setup.ts", import.meta.url));
const hosted = { ...project, globalSetup: [fileURLToPath(new URL("../src/test-host.ts", import.meta.url))], setupFiles: [hostSetup] };

await holdSuiteSlot({ label: `rstest (${root})` });

const shared = defineToolchainConfig({ root, include: ["src/**/*.test.{ts,tsx}", "dev/**/*.test.ts", "test/**/*.test.ts"] });

export default {
  ...shared,
  reporters: [...[shared.reporters ?? []].flat(), ...runLimitReporters(process.env)],
  projects: [
    { name: "components", ...hosted, include: ["src/**/*.test.{ts,tsx}"], setupFiles: [hostSetup, "./test/clear-tab-storage.ts"], testEnvironment: "happy-dom", tools: { swc: { jsc: { transform: { react: { runtime: "automatic" } } } } } },
    { name: "node", ...hosted, include: ["dev/**/*.test.ts", "test/**/*.test.ts"], exclude: ["test/**/*.page.test.ts"], testEnvironment: "node" },
    { name: "pages", ...hosted, include: ["test/**/*.page.test.ts"], testEnvironment: "node" },
  ],
};
