/**
 * The monitoring tunnel (HEY-295) against throwaway sshds of this user's own on 127.0.0.x: the real scripts, ssh settings and `authorized_keys` line. A loop stands in for systemd, and a sender
 * for Vector. Run with ATOMAUT_HOST_TESTS=1 on a host with /usr/sbin/sshd: CI runs it where a change reaches it, and each night. It takes about 5 minutes, and it searches 127.0.0.0/24 only.
 */
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { type AddressInfo, connect, createServer as createListener } from "node:net";
import { userInfo } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";
import { FLOOR_FILE } from "./read-door/log-reads/floor.ts";
import { serveReadDoor } from "./read-door/serve.ts";
import { serviceText, tunnelScript, tunnelSshConfig } from "./render.ts";
import type { Cleanup, Holds, LineEdit, LineFor, LoginArguments, Ports, RecordedAs, Sender, Sshd, Supervision, World } from "./tunnel.host.types.ts";
import { authorizedKeysLine, installReleaseScript, socketBlock } from "./tunnel.ts";
import { freePortBeside } from "./tunnel-ports/free-port-beside.test.support.ts";

const skip = process.env.ATOMAUT_HOST_TESTS === "1" && existsSync("/usr/sbin/sshd") ? false : "set ATOMAUT_HOST_TESTS=1 on a host with /usr/sbin/sshd";

const SECOND_MS = 1000;
const LIMIT_MS = 5 * 60 * SECOND_MS;
/** Vector's own: how long a request may go unanswered, and the longest wait before it is sent again. */
const REQUEST_MS = 60 * SECOND_MS;
const RETRY_MS = 30 * SECOND_MS;
const SEND_EVERY_MS = 2 * SECOND_MS;
/** The longest systemd waits between two starts, which is what it waits once it has restarted the unit a few times. */
const UNIT = serviceText("monitoring-tunnel.service", { DIR: "/d", TARGET: "t" });
const RESTART_MS = Number(/^RestartMaxDelaySec=(\d+)min$/m.exec(UNIT)?.[1]) * 60 * SECOND_MS;

const cleanups: Cleanup[] = [];
after(() => { for (const cleanup of cleanups.toReversed()) cleanup(); });

/** A store's tunnel folder and a shipper on 127.0.0.2 that accepts its key with the line `authorizedKeys` makes. */
async function world(authorizedKeys: LineFor = lineFor): Promise<World> {
  const store = temporaryDirectoryForFile("tunnel-store-");
  const directory = temporaryDirectoryForFile("tunnel-shipper-");
  const taken: number[] = [];
  const nextPort = async (): Promise<number> => {
    const port = await freePortBeside(taken);
    taken.push(port);
    return port;
  };
  const ports = { logs: await nextPort(), metrics: await nextPort() };
  const receive = { logs: await nextPort(), metrics: await nextPort() };
  const key = keyAt(join(store, "key"));
  const hostPublicKey = keyAt(join(directory, "host_key"));
  installReleaseScript(directory);
  writeFileSync(join(directory, "authorized_keys"), `${authorizedKeys(directory, key, ports)}\n`);
  const sshd = { address: "127.0.0.2", port: await nextPort(), hostKey: join(directory, "host_key"), authorizedKeys: join(directory, "authorized_keys") };
  writeFileSync(join(store, "tunnel.ssh_config"), tunnelSshConfig({ hostName: sshd.address, user: userInfo().username, port: String(sshd.port), alias: "agents", key: join(store, "key") }));
  writeFileSync(join(store, "tunnel.known_hosts"), `agents ${hostPublicKey}\n`);
  writeFileSync(join(store, "tunnel.sh"), tunnelScript({ network: "127.0.0", ports, receive }));
  return { store, shipper: { dir: directory, sshd, hostPublicKey }, ports, receive };
}

/** The installer's line for `key`, the script in `directory` and `ports`, from the loopback network the tests log in from. */
function lineFor(directory: string, key: string, ports: Ports): string {
  return authorizedKeysLine({ dir: directory, key, from: "127.0.0.0/24" }, ports);
}

function keyAt(path: string): string {
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "test", "-f", path]);
  return readFileSync(`${path}.pub`, "utf8").split(" ").slice(0, 2).join(" ");
}

/** Runs the tunnel of the folder `store` again and again, `restartMs` apart, as its service does; `log` is what it said. */
function supervise(store: string, restartMs: number): Supervision {
  let said = "";
  let running: ChildProcess | null = null;
  let isStopped = false;
  const start = (): void => {
    if (isStopped) return;
    running = spawn("sh", [join(store, "tunnel.sh")], { stdio: ["ignore", "ignore", "pipe"] });
    running.stderr?.on("data", (chunk) => { said += String(chunk); });
    running.on("exit", () => setTimeout(start, restartMs).unref());
  };
  cleanups.push(() => { isStopped = true; running?.kill("SIGTERM"); });
  start();
  return { log: () => said };
}

/** The store's write-only door on `port`: what was posted to it. */
function door(port: number): Set<string> {
  const lines = new Set<string>();
  const server: Server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => { body += String(chunk); });
    request.on("end", () => { lines.add(body); response.end(); });
  }).listen(port, "127.0.0.1");
  cleanups.push(() => { server.closeAllConnections(); server.close(); });
  return lines;
}

/** Posts numbered lines to the shipper's own `port`, one after another, each until it is taken. `next` is the number of the next new one. */
function sender(port: number): Sender {
  let number = 0;
  let isStopped = false;
  cleanups.push(() => { isStopped = true; });
  const isTaken = async (): Promise<boolean> => {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/`, { method: "POST", body: `line ${number}`, headers: { connection: "close" }, signal: AbortSignal.timeout(REQUEST_MS) });
      return response.ok;
    } catch {
      return false;
    }
  };
  const sendOne = async (): Promise<void> => {
    const wasTaken = await isTaken();
    if (wasTaken) number += 1;
    await sleep(wasTaken ? SEND_EVERY_MS : RETRY_MS, undefined, { ref: false });
  };
  const send = async (): Promise<void> => {
    while (!isStopped) await sendOne();
  };
  void send();
  return { next: () => number };
}

const recordsOf = (directory: string): number[] => (existsSync(join(directory, "tunnel-sessions")) ? readdirSync(join(directory, "tunnel-sessions")).map(Number) : []);

function endSessions(directory: string): void {
  for (const pid of recordsOf(directory)) spawnSync("kill", ["-9", String(pid)]);
}

/** Moves the `shipper` of a world to 127.0.0.3, stopping `oldSshd`, and leaves another host, with another key, at its old address. The old session goes silent without closing: it keeps the port and answers nothing. */
async function moveShipper({ shipper }: World, oldSshd: ChildProcess): Promise<void> {
  const [session] = recordsOf(shipper.dir);
  assert.ok(session, "the tunnel's session is recorded on the shipper");
  process.kill(session, "SIGSTOP");
  cleanups.push(() => spawnSync("kill", ["-9", String(session)]));
  oldSshd.kill("SIGKILL");
  await new Promise((resolve) => oldSshd.once("exit", resolve));
  keyAt(join(shipper.dir, "other_key"));
  await startSshd(shipper.dir, { ...shipper.sshd, hostKey: join(shipper.dir, "other_key") });
  await startSshd(shipper.dir, { ...shipper.sshd, address: "127.0.0.3" });
}

/** An sshd of this user's own on `address` and `port`, with `hostKey` and `authorizedKeys` and its settings, `block` last, in `directory`, stopped at the end of the file. It returns once the port answers. */
async function startSshd(directory: string, { address, port, hostKey, authorizedKeys }: Sshd, block = ""): Promise<ChildProcess> {
  const config = join(directory, `sshd-${address}-${port}.conf`);
  const lines = [`ListenAddress ${address}:${port}`, `HostKey ${hostKey}`, `AuthorizedKeysFile ${authorizedKeys}`, "PidFile none", "UsePAM no", "StrictModes no", "PasswordAuthentication no"];
  writeFileSync(config, `${lines.join("\n")}\n${block}`);
  const sshd = spawn("/usr/sbin/sshd", ["-D", "-f", config], { stdio: "ignore" });
  cleanups.push(() => sshd.kill("SIGKILL"));
  await answers(address, port);
  return sshd;
}

async function answers(address: string, port: number): Promise<void> {
  let isOpen = false;
  const attempt = () => {
    const socket = connect(port, address).on("connect", () => { isOpen = true; socket.destroy(); }).on("error", () => socket.destroy());
  };
  await eventually(`${address}:${port} answers`, () => { attempt(); return isOpen; });
}

/** The first answer of `url`, asked until there is one. */
async function answered(url: string): Promise<Response> {
  const deadline = Date.now() + 60 * SECOND_MS;
  let response = await attempted(url);
  while (response === null) {
    if (Date.now() > deadline) throw new Error(`no answer from ${url}`);
    response = await attempted(url, 200);
  }
  return response;
}

/** The answer of `url` after `waitMs`, or null when there is none. */
async function attempted(url: string, waitMs = 0): Promise<Response | null> {
  try {
    await sleep(waitMs);
    return await fetch(url, { headers: { connection: "close" }, signal: AbortSignal.timeout(5 * SECOND_MS) });
  } catch {
    return null;
  }
}

async function eventually(what: string, holds: Holds, withinMs = 60 * SECOND_MS): Promise<void> {
  const deadline = Date.now() + withinMs;
  while (!holds()) {
    if (Date.now() > deadline) throw new Error(`not in ${withinMs / SECOND_MS} s: ${what}`);
    await sleep(200);
  }
}

/** A forward through the tunnel's key, logged in with what `login` adds to `ssh`, to a Unix socket in `directory` gets no answer from it. */
async function refusesSocket(directory: string, login: LoginArguments): Promise<void> {
  const path = join(directory, "s.sock");
  let reached = 0;
  const service = createListener((socket) => { reached += 1; socket.end("reached"); }).listen(path);
  cleanups.push(() => service.close());
  const local = await freePortBeside([]);
  const forward = spawn("ssh", login("-N", "-L", `127.0.0.1:${local}:${path}`, "tunnel"), { stdio: ["ignore", "ignore", "pipe"] });
  cleanups.push(() => forward.kill("SIGKILL"));
  let refusal = "";
  forward.stderr?.on("data", (chunk) => { refusal += String(chunk); });
  await answers("127.0.0.1", local);
  await eventually("the socket forward is refused", () => refusal.includes("open failed"));
  assert.equal(reached, 0);
}

/** `ssh`'s arguments for a login with the tunnel's key of the folder `store`, followed by `args`. */
const loginWith = (store: string) => (...arguments_: string[]): string[] => ["-F", join(store, "tunnel.ssh_config"), "-o", `UserKnownHostsFile=${join(store, "tunnel.known_hosts")}`, ...arguments_];

/** Asks, logged in with what `login` adds to `ssh`, for the Unix socket `path` on the shipper, and returns what `ssh` said once the request was answered. */
async function askedForSocket(path: string, login: LoginArguments): Promise<string> {
  const forward = spawn("ssh", login("-v", "-N", "-o", "ExitOnForwardFailure=yes", "-R", `${path}:127.0.0.1:1`, "tunnel"), { stdio: ["ignore", "ignore", "pipe"] });
  cleanups.push(() => forward.kill("SIGKILL"));
  let said = "";
  forward.stderr?.on("data", (chunk) => { said += String(chunk); });
  await eventually("the socket forward is answered", () => /remote forward success|remote port forwarding failed/.test(said));
  forward.kill("SIGKILL");
  return said;
}

/** What the service behind `port` of this host says before it closes. */
function readFrom(port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let said = "";
    connect(port, "127.0.0.1").on("data", (chunk) => { said += String(chunk); }).on("close", () => resolve(said)).on("error", reject);
  });
}

const startedAt: RecordedAs = (pid) => readFileSync(`/proc/${pid}/stat`, "utf8").replace(/^.*\) /, "").split(" ", 20)[19] ?? "";

describe("the monitoring tunnel", () => {
  test("the address changes: the lines arrive again within 5 minutes, at the host with the pinned key", { skip, timeout: LIMIT_MS + 60 * SECOND_MS }, async () => {
    const made = await world();
    const oldSshd = await startSshd(made.shipper.dir, made.shipper.sshd);
    const lines = door(made.receive.logs);
    const tunnel = supervise(made.store, RESTART_MS);
    cleanups.push(() => endSessions(made.shipper.dir));
    const vector = sender(made.ports.logs);
    await eventually("the first line arrives", () => lines.has("line 0"));

    await moveShipper(made, oldSshd);
    const moved = Date.now();
    const awaited = `line ${vector.next() + 1}`;
    await eventually(`${awaited} arrives; the tunnel said:\n${tunnel.log()}`, () => lines.has(awaited), LIMIT_MS);
    console.log(`lines arrived again ${Math.round((Date.now() - moved) / SECOND_MS)} s after the address changed`);
    assert.equal(readFileSync(join(made.store, "tunnel.address"), "utf8"), "127.0.0.3\n");
  });

  const OLDER_LINES: Record<string, LineEdit> = {
    "runs /bin/true": (line) => line.replace(/command="[^"]*"/, 'command="/bin/true"'),
    "forces no command": (line) => line.replace(/,command="[^"]*"/, ""),
  };
  for (const [which, older] of Object.entries(OLDER_LINES)) {
    test(`a shipper whose line still ${which} gets a tunnel with no session`, { skip, timeout: 120 * SECOND_MS }, async () => {
      const made = await world((directory, key, ports) => older(lineFor(directory, key, ports)));
      await startSshd(made.shipper.dir, made.shipper.sshd);
      const lines = door(made.receive.logs);
      supervise(made.store, RETRY_MS);
      sender(made.ports.logs);
      await eventually("three lines arrive over one tunnel", () => lines.has("line 2"));
      assert.deepEqual(recordsOf(made.shipper.dir), [], "no session was asked for");
    });
  }

  test("with the read door's socket, a read and a metrics post go through the one forwarded port", { skip, timeout: 120 * SECOND_MS }, async () => {
    const made = await world();
    await startSshd(made.shipper.dir, made.shipper.sshd);
    const posted = door(made.receive.metrics);
    writeFileSync(join(made.store, FLOOR_FILE), "2026-01-01T00:00:00.000Z\n");
    const served = await serveReadDoor({ directory: made.store, stores: { logs: "http://127.0.0.1:1", metrics: "http://127.0.0.1:1", write: `http://127.0.0.1:${made.receive.metrics}` }, say: () => {} });
    cleanups.push(() => { served.closeAllConnections(); served.close(); }, () => endSessions(made.shipper.dir));
    const tunnel = supervise(made.store, RETRY_MS);
    await eventually(`the tunnel is open; it said:\n${tunnel.log()}`, () => recordsOf(made.shipper.dir).length === 1);
    const url = `http://127.0.0.1:${made.ports.metrics}`;
    const probed = await answered(`${url}/read/v1`);
    assert.deepEqual(await probed.json(), { door: 1 });
    const written = await fetch(`${url}/api/v1/write`, { method: "POST", body: "figures", headers: { connection: "close" } });
    assert.equal(written.status, 200);
    assert.ok(posted.has("figures"), "the post reaches the collector's port through the door");
  });

  test("with no socket at the start, the post reaches the store's write-only port and a read fails", { skip, timeout: 120 * SECOND_MS }, async () => {
    const made = await world();
    await startSshd(made.shipper.dir, made.shipper.sshd);
    const posted = new Set<string>();
    const collector = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk) => { body += String(chunk); });
      request.on("end", () => {
        if (request.method === "POST") posted.add(body);
        response.writeHead(request.method === "POST" ? 200 : 404).end();
      });
    }).listen(made.receive.metrics, "127.0.0.1");
    cleanups.push(() => { collector.closeAllConnections(); collector.close(); }, () => endSessions(made.shipper.dir));
    supervise(made.store, RETRY_MS);
    const url = `http://127.0.0.1:${made.ports.metrics}`;
    const unread = await answered(`${url}/read/v1`);
    assert.equal(unread.status, 404);
    await fetch(`${url}/api/v1/write`, { method: "POST", body: "figures", headers: { connection: "close" } });
    assert.ok(posted.has("figures"));
  });

  test("the key runs no command of its holder's, opens no other port either way and reaches no Unix socket", { skip, timeout: 120 * SECOND_MS }, async () => {
    const made = await world();
    await startSshd(made.shipper.dir, made.shipper.sshd);
    const login = loginWith(made.store);
    const marker = join(made.store, "ran");
    const ran = spawnSync("ssh", login("tunnel", `touch ${marker}`), { encoding: "utf8" });
    assert.equal(ran.status, 1, ran.stderr);
    assert.ok(!existsSync(marker), "the forced command ran in its place");
    const afterHold = spawnSync("ssh", login("tunnel", `hold; touch ${marker}`), { encoding: "utf8", timeout: 30 * SECOND_MS });
    assert.deepEqual([afterHold.status, afterHold.stdout], [1, ""], "only the exact word holds: anything else is refused");
    assert.ok(!existsSync(marker), "and none of its text is run");

    const permitted = Object.values(made.ports);
    const unpermitted = await freePortBeside([...permitted, ...Object.values(made.receive), made.shipper.sshd.port]);
    const other = spawnSync("ssh", login("-N", "-o", "ExitOnForwardFailure=yes", "-R", `127.0.0.1:${unpermitted}:127.0.0.1:1`, "tunnel"), { encoding: "utf8", timeout: 30 * SECOND_MS });
    assert.match(other.stderr, /remote port forwarding failed/, `asked for port ${unpermitted}, permitted ${permitted.join(" and ")}; ssh ended with status ${other.status}, signal ${other.signal}; it said: ${other.stderr}`);

    const service = createListener((socket) => socket.end("reached")).listen(0, "127.0.0.1");
    cleanups.push(() => service.close());
    const local = await freePortBeside([]);
    const forward = spawn("ssh", login("-N", "-L", `127.0.0.1:${local}:127.0.0.1:${(service.address() as AddressInfo).port}`, "tunnel"), { stdio: ["ignore", "ignore", "pipe"] });
    cleanups.push(() => forward.kill("SIGKILL"));
    let refusal = "";
    forward.stderr?.on("data", (chunk) => { refusal += String(chunk); });
    await answers("127.0.0.1", local);
    await eventually("the local forward is refused", () => refusal.includes("administratively prohibited"));
    await refusesSocket(made.store, login);
  });

  test("with the printed sshd block the key creates no Unix socket on the shipper, and both permitted ports still open", { skip, timeout: 120 * SECOND_MS }, async () => {
    const made = await world();
    const login = loginWith(made.store);
    const without = await startSshd(made.shipper.dir, made.shipper.sshd);
    const created = join(made.shipper.dir, "without.sock");
    assert.match(await askedForSocket(created, login), /remote forward success/);
    assert.ok(existsSync(created), "without the block the key creates the socket");
    without.kill("SIGKILL");
    await new Promise((resolve) => without.once("exit", resolve));

    await startSshd(made.shipper.dir, made.shipper.sshd, socketBlock(userInfo().username));
    const refused = join(made.shipper.dir, "with.sock");
    assert.match(await askedForSocket(refused, login), /remote port forwarding failed/);
    assert.ok(!existsSync(refused));
    const forwards = Object.values(made.ports).flatMap((port) => ["-R", `127.0.0.1:${port}:127.0.0.1:1`]);
    cleanups.push(() => endSessions(made.shipper.dir));
    const held = spawnSync("ssh", login("-o", "ExitOnForwardFailure=yes", ...forwards, "tunnel", "hold"), { encoding: "utf8", timeout: 5 * SECOND_MS });
    assert.equal((held.error as NodeJS.ErrnoException | undefined)?.code, "ETIMEDOUT", `the session still holds when its time here is up: ${held.stderr}`);
    assert.equal(recordsOf(made.shipper.dir).length, 1, "the hold command ran, so both ports were forwarded");
  });

  test("the printed sshd block stops the user's other keys from creating Unix sockets too, and leaves them their -L to one", { skip, timeout: 120 * SECOND_MS }, async () => {
    const ownKey = join(temporaryDirectoryForFile("tunnel-own-"), "key");
    const made = await world((directory, key, ports) => `${lineFor(directory, key, ports)}\n${keyAt(ownKey)}`);
    await startSshd(made.shipper.dir, made.shipper.sshd, socketBlock(userInfo().username));
    const own = (...arguments_: string[]) => ["-i", ownKey, ...loginWith(made.store)(...arguments_)];
    const refused = join(made.shipper.dir, "own.sock");
    assert.match(await askedForSocket(refused, own), /remote port forwarding failed/);
    assert.ok(!existsSync(refused));

    const path = join(made.shipper.dir, "service.sock");
    const service = createListener((socket) => socket.end("reached")).listen(path);
    cleanups.push(() => service.close());
    const local = await freePortBeside([]);
    const forward = spawn("ssh", own("-N", "-L", `127.0.0.1:${local}:${path}`, "tunnel"), { stdio: "ignore" });
    cleanups.push(() => forward.kill("SIGKILL"));
    await answers("127.0.0.1", local);
    assert.equal(await readFrom(local), "reached");
  });

  test("a login from outside the line's from= is refused", { skip, timeout: 120 * SECOND_MS }, async () => {
    const made = await world((directory, key, ports) => authorizedKeysLine({ dir: directory, key, from: "198.51.100.0/24" }, ports));
    await startSshd(made.shipper.dir, made.shipper.sshd);
    const refused = spawnSync("ssh", loginWith(made.store)("tunnel", "release"), { encoding: "utf8" });
    assert.equal(refused.status, 255);
    assert.match(refused.stderr, /Permission denied/);
  });

  test("the release ends the recorded sshd only: not another program, and not a later process with the number", { skip }, async () => {
    const made = await world();
    const sessions = join(made.shipper.dir, "tunnel-sessions");
    execFileSync("mkdir", ["-p", sessions]);
    const standIn = join(made.shipper.dir, "sshd-stand-in");
    writeFileSync(standIn, "#!/bin/sh\nread -r line\n", { mode: 0o755 });
    const running = (command: string, recordedAs: RecordedAs): ChildProcess => {
      const child = spawn(command, ["60"], { stdio: ["pipe", "ignore", "ignore"] });
      cleanups.push(() => child.kill("SIGKILL"));
      writeFileSync(join(sessions, String(child.pid)), `${recordedAs(child.pid ?? 0)}\n`);
      return child;
    };
    const session = running(standIn, startedAt);
    const laterWithTheNumber = running(standIn, () => "1");
    const otherProgram = running("/bin/sleep", startedAt);
    const ended = new Promise((resolve) => session.once("exit", (_code, signal) => resolve(signal)));

    execFileSync("sh", [join(made.shipper.dir, "release-tunnel.sh")], { env: { ...process.env, SSH_ORIGINAL_COMMAND: "release" } });

    assert.equal(await ended, "SIGKILL");
    await sleep(200);
    assert.deepEqual([laterWithTheNumber.exitCode, laterWithTheNumber.signalCode, otherProgram.exitCode, otherProgram.signalCode], [null, null, null, null]);
    assert.deepEqual(readdirSync(sessions), []);

    const anotherUsers = running(standIn, startedAt);
    const bin = join(made.shipper.dir, "bin");
    execFileSync("mkdir", ["-p", bin]);
    writeFileSync(join(bin, "id"), "#!/bin/sh\necho 4242\n", { mode: 0o755 });
    execFileSync("sh", [join(made.shipper.dir, "release-tunnel.sh")], { env: { ...process.env, SSH_ORIGINAL_COMMAND: "release", PATH: `${bin}:${process.env.PATH}` } });
    await sleep(200);
    assert.deepEqual([anotherUsers.exitCode, anotherUsers.signalCode], [null, null], "the script's user is not the process's");
  });
});
