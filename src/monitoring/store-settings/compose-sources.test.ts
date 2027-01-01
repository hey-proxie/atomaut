/**
 * HEY-648: an update delivers only some of what the store's `compose.yaml` reads from the host. A release that makes it read another path would start the containers on an empty folder that Docker makes
 * there, so the file is held here to the paths an update or the installer is known to put in place.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { parse, stringify } from "yaml";

import { MONITORING_DIR } from "../journal.ts";
import type { Compose, ComposeChange, EnvironmentFile, Mount, Service } from "./compose-sources.types.ts";

/** Delivered by an update, but for `admin_password`, which the installer makes once. */
const DELIVERED = new Set(["./grafana/provisioning", "./grafana/dashboards", "./admin_password"]);

/** Fails, naming them, on the host paths the compose file `text` reads that nothing delivers. */
function assertDelivered(text: string): void {
  const unknown = hostPaths(text).filter((path) => !DELIVERED.has(path));
  assert.deepEqual(unknown, [], `compose.yaml reads ${unknown.join(", ")}, which no update delivers: an update must put it in place before the step "the store's settings" runs, because Compose starts the containers there`);
}

/** Every host path the compose file `text` reads. */
function hostPaths(text: string): string[] {
  const { services, secrets = {}, configs = {} } = parse(text, { merge: true }) as Compose;
  const topLevel = [...Object.values(secrets), ...Object.values(configs)].flatMap(({ file }) => (file === undefined ? [] : [file]));
  return [...Object.values(services).flatMap(pathsOfService), ...topLevel];
}

function pathsOfService({ volumes = [], env_file: environmentFiles = [] }: Service): string[] {
  const environment = [environmentFiles].flat().map((entry) => (typeof entry === "string" ? entry : entry.path));
  return [...volumes.flatMap(boundPaths), ...environment];
}

/** The host path that `mount` reads, none for a volume Docker keeps. In the short form a source is a path when it starts as one or holds a variable; any other is a volume's name. */
function boundPaths(mount: Mount): string[] {
  if (typeof mount !== "string") return mount.type === "bind" ? [mount.source ?? ""] : [];
  const [, source] = /^((?:\$\{[^}]*\}|[^:$])+):/.exec(mount) ?? [];
  return source !== undefined && /^[./~]|\$/.test(source) ? [source] : [];
}

const released = readFileSync(join(MONITORING_DIR, "compose.yaml"), "utf8");

/** The release's compose file with `change` made to it. */
function changed(change: ComposeChange): string {
  const compose = parse(released, { merge: true }) as Compose;
  change(compose);
  return stringify(compose);
}

const mounting = (mount: Mount): ComposeChange => (compose) => void compose.services.victorialogs?.volumes?.push(mount);
const reading = (environmentFiles: EnvironmentFile | EnvironmentFile[]): ComposeChange => (compose) => void Object.assign(compose.services.victoriametrics ?? {}, { env_file: environmentFiles });

const ADDED: Record<string, ComposeChange> = {
  "a short bind mount": mounting("./added:/etc/added:ro"),
  "a short bind mount of an interpolated source": mounting("${ADDED:-./added}:/etc/added"),
  "a long bind mount": mounting({ type: "bind", source: "./added" }),
  "an env_file": reading("./added"),
  "an env_file in a list": reading(["./added"]),
  "an env_file with options": reading([{ path: "./added" }]),
  "a secret's file": (compose) => void Object.assign(compose.secrets ?? {}, { added: { file: "./added" } }),
  "a config's file": (compose) => void Object.assign(compose, { configs: { added: { file: "./added" } } }),
};

test("the release's compose file reads only host paths that are delivered", () => {
  assert.ok(hostPaths(released).includes("./grafana/provisioning"), "the reading finds the mounts");
  assertDelivered(released);
});

test("a compose file that reads one more host path of any kind is refused, and the failure names it", () => {
  for (const [kind, change] of Object.entries(ADDED)) assert.throws(() => assertDelivered(changed(change)), /added.*which no update delivers/s, kind);
});

test("a named volume and an anonymous one are no host path", () => {
  assertDelivered(changed(mounting("logs-data:/more")));
  assertDelivered(changed(mounting("/anonymous")));
  assertDelivered(changed(mounting({ type: "volume", source: "logs-data" })));
});
