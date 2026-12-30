/**
 * HEY-511 against a real Docker: a throwaway store on free ports, one setting of VictoriaMetrics changed, and what that leaves alone. It takes the project name of its own, never the installed store's.
 * Run with ATOMAUT_HOST_TESTS=1 on a host with Docker: CI runs it where a change reaches it, and each night. It takes under 2 minutes.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { defaultPlace } from "../install-program.ts";
import { composeArguments, writeStoreFiles } from "../install-program/store-files.ts";
import { MONITORING_DIR } from "../journal.ts";
import { freePort, until, WAIT_MS } from "../store-fixture.ts";
import { refreshStoreSettings } from "./store-settings.ts";
import { removeStore, throwawayDocker } from "./store-settings-fixture.ts";

const skip = process.env.ATOMAUT_HOST_TESTS === "1" ? false : "set ATOMAUT_HOST_TESTS=1 on a host with Docker";
after(removeStore);

test("only the store whose setting changed is recreated, what it held stays, and a second update recreates nothing", { skip, timeout: WAIT_MS }, async () => {
  const place = defaultPlace(temporaryDirectory("store-settings-host-"));
  mkdirSync(place.dir, { recursive: true });
  mkdirSync(place.unitDir, { recursive: true });
  writeFileSync(join(place.unitDir, "monitoring-vector.service"), "unit");
  writeStoreFiles(place.dir, process.getuid?.() ?? 0);
  const [grafana, logs, metrics] = [await freePort(), await freePort(), await freePort()];
  const docker = throwawayDocker({ MONITORING_GRAFANA_PORT: String(grafana), MONITORING_LOGS_PORT: String(logs), MONITORING_METRICS_PORT: String(metrics) });
  const ids = () => Object.fromEntries(["grafana", "victorialogs", "victoriametrics"].map((service) => [service, docker([...composeArguments(place), "ps", "--quiet", service]).trim()]));
  const store = `http://127.0.0.1:${metrics}`;
  const isAnswering = async () => {
    const response = await fetch(`${store}/health`);
    return response.ok;
  };
  const isHeld = async () => {
    const response = await fetch(`${store}/api/v1/export?match[]=kept_figure`);
    const exported = await response.text();
    return exported.includes("kept_figure");
  };

  docker([...composeArguments(place), "up", "--detach"]);
  await until("the metrics store answers", isAnswering);
  await fetch(`${store}/api/v1/import/prometheus`, { method: "POST", body: "kept_figure 7\n" });
  await until("the figure is stored", isHeld);
  const first = ids();

  const changed = readFileSync(join(MONITORING_DIR, "compose.yaml"), "utf8").replace("-memory.allowedBytes=48MiB", "-memory.allowedBytes=64MiB");
  const release = join(temporaryDirectory("store-settings-release-"), "compose.yaml");
  writeFileSync(release, changed);
  const seams = { release, docker, say: () => {} };
  refreshStoreSettings({ place, seams });
  const second = ids();
  assert.notEqual(second.victoriametrics, first.victoriametrics);
  assert.deepEqual([second.grafana, second.victorialogs], [first.grafana, first.victorialogs]);
  await until("the recreated store answers", isAnswering);
  assert.equal(await isHeld(), true, "the figure written before is still there");

  refreshStoreSettings({ place, seams });
  assert.deepEqual(ids(), second);
});
