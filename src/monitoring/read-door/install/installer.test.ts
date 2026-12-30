/** HEY-592: a fresh install of a store with a tunnel gets the read door, and an uninstall takes it away. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import type { Place, Seams } from "../../install.types.ts";
import { install, optionsOf } from "../../install-program.ts";
import { FLOOR_FILE } from "../log-reads/floor.ts";
import { doorUnit } from "./install-door.ts";

const DOOR = "monitoring-door.service";
const PINNED = "ssh-ed25519 AAAAshipperkey";

/** A store host in a folder of its own, whose stand-in records each command; `hasAnswer` is whether its door answers. */
function storeHost({ hasAnswer = true } = {}) {
  const root = temporaryDirectory("door-installer-");
  const place: Place = { dir: join(root, "install"), unitDir: join(root, "units"), sshDir: join(root, "ssh"), hostKeyFile: join(root, "host.pub") };
  mkdirSync(place.sshDir);
  writeFileSync(join(place.sshDir, "known_hosts"), "agents trusted before\n");
  const ran: string[] = [];
  const seams: Seams = {
    run: (command, arguments_) => {
      ran.push([command, ...arguments_].join(" "));
      if (command === "ssh-keygen") writeFileSync(arguments_.at(-1) ?? "", "private key");
      else if (command === "sh") writeFileSync(join(dirname(arguments_[0] ?? ""), "tunnel.address"), "192.0.2.9\n");
      else if (!hasAnswer && command === process.execPath) throw new Error("the door did not answer");
    },
    output: (_command, arguments_) => {
      if (arguments_[0] === "-G") return "user me\nhostname 192.0.2.7\nport 22\nhostkeyalias agents\n";
      return arguments_[0] === "-y" ? "ssh-ed25519 AAAAstorekey tunnel\n" : `# Host agents found: line 1\nagents ${PINNED}\n`;
    },
    fetchVector: async (path) => writeFileSync(path, "binary"),
    readsWholeJournal: () => true,
    settle: async () => {},
    scan: async () => "scan: 0 lines",
    viewerToken: async () => {},
    takeDashboards: () => {},
    say: () => {},
    uid: 1234,
  };
  const at = (words: string) => ran.findIndex((line) => line.endsWith(words));
  return { place, ran, at, seams };
}

const STORE = ["--role=store", "--tunnel-to=agents"];

test("the door has its floor and answers before the tunnel starts, and --uninstall takes both away", async () => {
  const { place, ran, at, seams } = storeHost();
  await install(optionsOf(STORE), place, seams);
  const floor = join(place.dir, FLOOR_FILE);
  assert.equal(readFileSync(join(place.unitDir, DOOR), "utf8"), doorUnit(place.dir));
  assert.ok(existsSync(floor));
  const order = [at(`restart ${DOOR}`), at(`probe-program.ts ${place.dir}/read-door.sock`), at("restart monitoring-tunnel.service")];
  assert.ok(!order.includes(-1), ran.join("\n"));
  assert.deepEqual(order, order.toSorted((a, b) => a - b), ran.join("\n"));
  assert.ok(ran.includes(`systemctl --user is-active ${DOOR}`));
  await install(optionsOf(["--role=store", "--uninstall"]), place, seams);
  assert.deepEqual([existsSync(floor), existsSync(join(place.unitDir, DOOR))], [false, false]);
  assert.ok(ran.includes(`systemctl --user disable --now ${DOOR}`));
});

test("a door that does not answer is stopped and fails the install, after the tunnel was started without it", async () => {
  const { place, ran, at, seams } = storeHost({ hasAnswer: false });
  await assert.rejects(install(optionsOf(STORE), place, seams), /the door did not answer/);
  const order = [at(`stop ${DOOR}`), at("restart monitoring-tunnel.service")];
  assert.ok(!order.includes(-1), ran.join("\n"));
  assert.deepEqual(order, order.toSorted((a, b) => a - b), ran.join("\n"));
});
