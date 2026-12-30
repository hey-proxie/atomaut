import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { existsSync } from "node:fs";
import { type AddressInfo, createServer, type Server } from "node:net";
import { fileURLToPath } from "node:url";

import { UI_ROOT, waitUntilAnswering } from "../site.ts";
import type { ConnectionTaker } from "./run-limit.test.types.ts";
import { limitOf, runLimitReporters } from "./run-limit.ts";
import { RunProgress, spanOf } from "./run-progress.ts";

const RSTEST = `${UI_ROOT}node_modules/@rstest/core/bin/rstest.js`;
const FIXTURE_CONFIG = fileURLToPath(new URL("fixture/rstest.config.ts", import.meta.url));
const FIXTURE_LIMIT_MS = 5000;
/** The fixture's own limit, and time for rstest to start and end. Under this file's 30 seconds a test, so a run the reporter does not stop fails on its status. */
const FIXTURE_GIVE_UP_MS = 25_000;

/** For a reporter that is made here and must not end this file's worker. */
const NEVER_REACHED_MS = 3_600_000;

const runFixture = (): SpawnSyncReturns<string> =>
  spawnSync(process.execPath, [RSTEST, "run", "--config", FIXTURE_CONFIG], {
    cwd: UI_ROOT, encoding: "utf8", timeout: FIXTURE_GIVE_UP_MS, killSignal: "SIGKILL", env: { ...process.env, UI_TEST_LIMIT_MS: String(FIXTURE_LIMIT_MS) },
  });

/** The reporters of `ui/rstest.config.ts`, loaded as a run with a limit loads it. */
async function configuredReporters(): Promise<readonly unknown[]> {
  rs.stubEnv("UI_TEST_LIMIT_MS", String(NEVER_REACHED_MS));
  const { default: config } = await import("../../rstest.config.ts");
  rs.unstubAllEnvs();
  return config.reporters;
}

describe("a run that reaches its limit", () => {
  let run: SpawnSyncReturns<string>;
  beforeAll(() => { run = runFixture(); });

  it("ends red and says the limit it reached, with what passed and failed", () => {
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("ui:test ran for its limit of 5s and was stopped: 1 tests passed, 2 failed");
  });

  it("names the test that was running, its file and for how long", () => {
    expect(run.stderr).toMatch(/a page > never ends \(\[\S+\] test\/run-limit\/fixture\/never-ends\.fixture\.ts\), for \d+s/);
  });

  it("names the file alone when none of its tests has started", () => {
    expect(run.stderr).toMatch(/\[\S+\] test\/run-limit\/fixture\/stuck-hook\.fixture\.ts, in none of its tests, for \d+s/);
  });

  it("groups the failures by the first line of their message, with a count and one example", () => {
    expect(run.stderr).toMatch(/2 × the page sent no report, e\.g\. a page > fails at once \(/);
    expect(run.stderr.split("Failures, by message:", 2)[1]).not.toContain("and a second line");
  });

  it("leaves no process of a stuck test behind", () => {
    const pid = /held pid (\d+)/.exec(run.stdout + run.stderr)?.[1];
    expect(pid).toBeDefined();
    expect(existsSync(`/proc/${pid}`)).toBe(false);
  });
});

describe("the summary", () => {
  const file = { testPath: `${UI_ROOT}test/one.page.test.ts`, project: "pages" };
  const failed = (testId: string, message: string) => ({ ...file, testId, name: testId, status: "fail" as const, errors: [{ message }] });

  it("puts the most frequent failure first", () => {
    const progress = new RunProgress();
    progress.testEnded(failed("a", "rare"));
    progress.testEnded(failed("b", "often"));
    progress.testEnded(failed("c", "often"));
    const summary = progress.summary(0);
    expect(summary.indexOf("2 × often")).toBeGreaterThan(-1);
    expect(summary.indexOf("2 × often")).toBeLessThan(summary.indexOf("1 × rare"));
  });

  it("counts a file's own error, which belongs to no test, and stops listing the file as running", () => {
    const progress = new RunProgress();
    progress.fileStarted(file, 0);
    progress.fileEnded({ ...failed("f", "the module did not load"), results: [] });
    expect(progress.summary(0)).toContain("1 × the module did not load, e.g. [pages] test/one.page.test.ts");
    expect(progress.summary(0)).toContain("No test file was running.");
  });

  it("writes a time over a minute in minutes and seconds", () => {
    expect([spanOf(12_000), spanOf(600_000), spanOf(252_000)]).toEqual(["12s", "10m 0s", "4m 12s"]);
  });
});

describe("when the limit applies", () => {
  it("is 10 minutes on CI, none on a local run, and what UI_TEST_LIMIT_MS says on either", () => {
    expect(limitOf({ CI: "true" })).toBe(600_000);
    expect(limitOf({})).toBeNull();
    expect(limitOf({ CI: "false" })).toBeNull();
    expect(limitOf({ UI_TEST_LIMIT_MS: "5000" })).toBe(5000);
    expect(limitOf({ CI: "true", UI_TEST_LIMIT_MS: "5000" })).toBe(5000);
    expect(() => limitOf({ UI_TEST_LIMIT_MS: "5s" })).toThrow(/UI_TEST_LIMIT_MS is "5s"/);
  });

  it("adds one reporter on CI and none locally", () => {
    expect(runLimitReporters({ CI: "true" })).toHaveLength(1);
    expect(runLimitReporters({})).toEqual([]);
  });

  it("is in the UI's own config, after the toolchain's reporters", async () => {
    const reporters = await configuredReporters();
    expect(reporters.length).toBeGreaterThan(1);
    expect((reporters.at(-1) as object).constructor.name).toBe(runLimitReporters({ CI: "true" })[0].constructor.name);
  });
});

/** A server that takes every connection, and hands each to `take` with its number, listening on a free port. A client that gives up resets its connection, which is no error here. */
async function listening(take: ConnectionTaker): Promise<Server> {
  let count = 0;
  const server = createServer((socket) => {
    socket.on("error", () => {});
    count += 1;
    take(socket, count);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return server;
}

const originOf = (server: Server): string => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

describe("the wait for astro preview", () => {
  let silent: Server;
  let slowToWake: Server;
  beforeAll(async () => {
    silent = await listening(() => {});
    slowToWake = await listening((socket, count) => { if (count > 1) socket.end("HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"); });
  });
  afterAll(() => { silent.close(); slowToWake.close(); });

  it("asks again when the server never answers the first ask", async () => {
    await expect(waitUntilAnswering(originOf(slowToWake), () => "", 20_000)).resolves.toBeUndefined();
  });

  it("ends at its deadline, quoting the server's stderr, when the server takes the connection and never answers", async () => {
    const started = Date.now();
    await expect(waitUntilAnswering(originOf(silent), () => "still starting", 1000)).rejects.toThrow(/did not answer at \S+ within 1 seconds: still starting/);
    expect(Date.now() - started).toBeLessThan(5000);
  });
});
