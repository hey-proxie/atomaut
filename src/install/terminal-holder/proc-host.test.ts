/** no-token: none -- a `/proc` made in a temporary folder; nothing on this machine is read or signalled */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { procPortHost } from "./proc-host.ts";

/** A `/proc/net/tcp` line: a socket on `local` (hex address and port) in `state`, of `uid`, with `inode`. */
const socket = (local: string, { state = "0A", uid = 501, inode = 900 } = {}) => `   0: ${local} 00000000:0000 ${state} 00000000:00000000 00:00000000 00000000  ${uid}        0 ${inode} 1 0000000000000000 100 0 0 10 0`;

function procWith(overIpv4: string[], overIpv6: string[] = []) {
  const root = temporaryDirectory("proc-");
  mkdirSync(join(root, "net"));
  writeFileSync(join(root, "net", "tcp"), ["  sl  local_address rem_address   st", ...overIpv4].join("\n"));
  writeFileSync(join(root, "net", "tcp6"), ["  sl  local_address remote_address   st", ...overIpv6].join("\n"));
  return root;
}

/** Adds the process `pid` to the `/proc` at `root`: a child of `ppid` in `state`, holding the sockets of `inodes`, with `environ` as its environment. */
function addProcess(root: string, pid: number, { ppid = 1, state = "S", inodes = [] as number[], environ = "" } = {}) {
  const folder = join(root, String(pid));
  mkdirSync(join(folder, "fd"), { recursive: true });
  for (const [fd, inode] of inodes.entries()) symlinkSync(`socket:[${inode}]`, join(folder, "fd", String(fd)));
  const fields = [state, ppid, ...Array.from({ length: 17 }, () => 0), 4242, 0];
  writeFileSync(join(folder, "stat"), `${pid} (ovis (server)) ${fields.join(" ")}\n`);
  writeFileSync(join(folder, "status"), "Name:\tovis-server\nUid:\t501\t501\t501\t501\n");
  writeFileSync(join(folder, "cgroup"), "0::/user.slice/session.scope\n");
  writeFileSync(join(folder, "environ"), environ);
  symlinkSync("/old/release/ovis-server", join(folder, "exe"));
}

const PORT_HEX = (7318).toString(16).toUpperCase();

test("HEY-296: the listeners are those on the port where the unit would listen, with the process that holds each", () => {
  const root = procWith([
    socket(`0100007F:${PORT_HEX}`, { inode: 900 }),
    socket(`0100007F:${PORT_HEX}`, { state: "01", inode: 901 }),
    socket("0100007F:1C97", { inode: 902 }),
    socket(`0200007F:${PORT_HEX}`, { inode: 903 }),
  ], [socket(`00000000000000000000000000000000:${PORT_HEX}`, { uid: 0, inode: 904 })]);
  addProcess(root, 100, { inodes: [900] });
  addProcess(root, 101, { ppid: 100, inodes: [900, 902] });
  assert.deepEqual(procPortHost(root).listeners(7318), [{ uid: 501, pid: 101 }, { uid: 0, pid: null }]);
});

test("HEY-296: with no table of sockets the listeners are unknown, and a port nobody listens on has none", () => {
  assert.equal(procPortHost(temporaryDirectory("proc-empty-")).listeners(7318), null);
  assert.deepEqual(procPortHost(procWith([])).listeners(7318), []);
});

test("HEY-296: a process is read with only the four variables of its environment, and one that waits to be reaped is gone", () => {
  const root = procWith([]);
  addProcess(root, 101, { ppid: 100, environ: "PORT=7318\0SECRET=hunter2\0HERDR_SOCKET=/s=1\0" });
  addProcess(root, 102, { state: "Z" });
  const host = procPortHost(root);
  assert.deepEqual(host.process(101), { uid: 501, ppid: 100, startTime: "4242", cgroup: "/user.slice/session.scope", environment: { PORT: "7318", HERDR_SOCKET: "/s=1" }, folder: "/old/release" });
  assert.equal(host.process(102), null);
  assert.equal(host.process(103), null);
});
