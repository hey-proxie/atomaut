import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { parse } from "yaml";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import type { BatchedConfig, ComposeFile, Dashboard, Place, ReceiveConfig, Rule, RuleDeletions, RuleFile, Seams, Service, VectorConfigShape } from "./install.types.ts";
import { fetchVector, install, optionsOf, writeStoreFiles } from "./install-program.ts";
import { MONITORING_DIR, secretPatterns } from "./journal.ts";
import { doorUnit } from "./read-door/install-door.ts";
import { refreshDashboards } from "./project-dashboards/refresh-dashboards.ts";
import { collectorUnit, expectedRuns, holdsNoSecret, missedRunRules, receiveConfig, serviceText, vectorConfig } from "./render.ts";
import { authorizedKeysLine, socketBlock } from "./tunnel.ts";

/** A Vector run that refuses every configuration, as Vector does when it finds one invalid. */
const throwingRun = () => { throw new Error("invalid configuration"); };

/**
 * A service manager that finds every unit still activating, so it is not up.
 * @param command the program that is run
 * @param arguments_ the arguments the command is run with
 */
const failingIsActiveRun = (command: string, arguments_: readonly string[]) => { if (arguments_.includes("is-active")) throw new Error(`${command}: activating`); };

const compose = parse(readFileSync(join(MONITORING_DIR, "compose.yaml"), "utf8"), { merge: true }) as ComposeFile;
const services = Object.values(compose.services);
const megabytesOf = (limit: string): number => Number(/^(\d+)[mM]$/.exec(limit)?.[1] ?? NaN);
const memoryOf = (unit: string): string => /^MemoryMax=(\S+)$/m.exec(unit)?.[1] ?? "";

test("every published port is on 127.0.0.1", () => {
  const ports = services.flatMap((service) => service.ports);
  assert.equal(ports.length, 3);
  for (const port of ports) assert.match(port, /^127\.0\.0\.1:/);
});

const composeText = readFileSync(join(MONITORING_DIR, "compose.yaml"), "utf8");

test("the metrics store's limit is at least twice the measured figure written above it (HEY-511)", () => {
  const measured = /^ +# Measured \d{4}-\d{2}-\d{2}: \d+ series and a dashboard open, at most (\d+) MiB\.\n +mem_limit: (\S+)\n +memswap_limit: (\S+)$/m.exec(composeText);
  assert.ok(measured, "the Measured line stands directly above the limit");
  const [, figure = "", limit = "", swap = ""] = measured;
  const { victoriametrics } = compose.services;
  assert.deepEqual([limit, swap], [victoriametrics.mem_limit, victoriametrics.memswap_limit], "the figure is the metrics store's");
  assert.equal(limit, "512m");
  assert.equal(swap, limit);
  assert.ok(Number(figure) > 0 && megabytesOf(limit) >= 2 * Number(figure), `${limit} for ${figure} MiB`);
});

test("the memory limits of the stack and Vector add up to what line 2 says, at most 1792 MB, with no swap beyond them", () => {
  const vector = memoryOf(collectorUnit({ directory: "/d", isReceiving: true }));
  const total = services.reduce((sum, service) => sum + megabytesOf(service.mem_limit), megabytesOf(vector));
  assert.ok(total <= 1792, `${total} MB`);
  assert.equal(/add up to (\d+) MB/.exec(composeText)?.[1], String(total));
  for (const service of services) assert.equal(service.memswap_limit, service.mem_limit);
});

test("the collector that receives has 256M and the door for a shipper, and one that only sends keeps 128M (HEY-542)", () => {
  const [receiving, sending] = [collectorUnit({ directory: "/d", isReceiving: true }), collectorUnit({ directory: "/d", isReceiving: false })];
  assert.deepEqual([memoryOf(receiving), memoryOf(sending)], ["256M", "128M"]);
  assert.deepEqual([receiving.includes('--config "/d/receive.yaml"'), sending.includes("receive.yaml")], [true, false]);
});

test("a sender posts at most 1,000 lines, which fill the receiver's batch at once, and it waits a second for fewer (HEY-542)", () => {
  const sending = parse(vectorConfig("/d", secretPatterns())) as BatchedConfig;
  const receiving = parse(receiveConfig()) as BatchedConfig;
  assert.deepEqual(sending.sinks.logs?.batch, { timeout_secs: 10, max_events: 1000 });
  assert.deepEqual(receiving.sinks.relayed_logs?.batch, { max_events: 1000, timeout_secs: 1 });
});

test("the log store's memory is set together with how many queries it runs at once", () => {
  const { mem_limit, memswap_limit, command = [] } = compose.services.victorialogs;
  const flags = ["-memory.allowedBytes=", "-search.maxConcurrentRequests=", "-defaultParallelReaders="].map((flag) => command.find((argument) => argument.startsWith(flag)));
  assert.deepEqual([mem_limit, memswap_limit, ...flags], ["512m", "512m", "-memory.allowedBytes=256MiB", "-search.maxConcurrentRequests=2", "-defaultParallelReaders=4"]);
});

test("logs and metrics are kept 30 days, and the logs have a size cap under the 20 GB budget", () => {
  const { victorialogs, victoriametrics } = compose.services;
  for (const store of [victorialogs, victoriametrics]) assert.ok(store.command?.includes("-retentionPeriod=30d"));
  assert.ok(victorialogs.command?.includes("-retention.maxDiskSpaceUsageBytes=15GiB"));
});

test("Grafana has a sign-in and reports nothing, images are pinned by digest, and no container logs to the journal", () => {
  const environment = compose.services.grafana.environment ?? {};
  const off = ["GF_AUTH_ANONYMOUS_ENABLED", "GF_USERS_ALLOW_SIGN_UP", "GF_ANALYTICS_REPORTING_ENABLED", "GF_ANALYTICS_CHECK_FOR_UPDATES", "GF_ANALYTICS_CHECK_FOR_PLUGIN_UPDATES"];
  for (const name of off) assert.equal(environment[name], "false", name);
  for (const service of services) {
    assert.match(service.image, /@sha256:[0-9a-f]{64}$/);
    assert.equal(service.logging.driver, "local");
  }
});

test("Vector's filter holds every pattern, with its case flag", () => {
  const condition = holdsNoSecret(secretPatterns());
  for (const pattern of secretPatterns()) assert.ok(condition.includes(`r'${pattern.ignoreCase ? "(?i)" : ""}${pattern.regex}'`), pattern.name);
  assert.ok(secretPatterns().every((pattern) => !pattern.regex.includes("'") && !/\$[{A-Za-z_]/.test(pattern.regex)), "a quote or a $NAME would break Vector's configuration");
});

test("the store's door takes metrics on the path a shipper posts them to", () => {
  const endpoint = /endpoint: "(.+)"/.exec(vectorConfig("/d", secretPatterns()))?.[1] ?? "";
  const posted = new URL(endpoint).pathname;
  const door = parse(receiveConfig()) as ReceiveConfig;
  assert.equal(door.sources.received_metrics.path, posted);
});

test("Vector reads the current boot only, which it accepts on every systemd version", () => {
  const config = parse(vectorConfig("/d", secretPatterns())) as VectorConfigShape;
  assert.equal(config.sources.journal.current_boot_only, true);
});

test("a template with a value missing is refused", () => {
  assert.throws(() => serviceText("monitoring-tunnel.service", {}), /nothing to put in @TARGET@/);
});

test("the tunnel's service runs the script, waits 30 seconds to 2 minutes between starts and never gives up", () => {
  const unit = serviceText("monitoring-tunnel.service", { DIR: "/d", TARGET: "agents" });
  for (const line of ['ExecStart=/bin/sh "/d/tunnel.sh"', "Restart=always", "RestartSec=30", "RestartSteps=4", "RestartMaxDelaySec=2min", "StartLimitIntervalSec=0"]) assert.ok(unit.split("\n").includes(line), line);
});

test("the ssh target of the tunnel cannot be an option or a second word, and only the store has one", () => {
  assert.equal(optionsOf(["--role=store", "--tunnel-to=me@agents"]).tunnelTo, "me@agents");
  assert.throws(() => optionsOf(["--role=store", "--tunnel-to=-oProxyCommand=x"]), /ssh target/);
  assert.throws(() => optionsOf(["--role=store", "--tunnel-to=agents rm"]), /ssh target/);
  assert.throws(() => optionsOf(["--role=shipper", "--tunnel-to=agents"]), /store only/);
  assert.throws(() => optionsOf([]), /usage:/);
});

const STORE_KEY = "ssh-ed25519 AAAAstorekey";
const SHIPPER_KEY = "ssh-ed25519 AAAAshipperkey";

function fakeHost() {
  const root = temporaryDirectory("monitoring-install-");
  const place: Place = { dir: join(root, "install"), unitDir: join(root, "units"), sshDir: join(root, "ssh"), hostKeyFile: join(root, "host.pub") };
  mkdirSync(place.sshDir);
  writeFileSync(join(place.sshDir, "known_hosts"), "agents trusted before\n");
  writeFileSync(place.hostKeyFile, `${SHIPPER_KEY} root@agents\n`);
  const ran: string[] = [];
  const said: string[] = [];
  const seams: Seams = {
    run: (command, arguments_) => {
      ran.push([command, ...arguments_].join(" "));
      if (command === "ssh-keygen") writeFileSync(arguments_.at(-1) ?? "", "private key");
      else if (command === "sh") writeFileSync(join(dirname(arguments_[0] ?? ""), "tunnel.address"), "192.0.2.9\n");
    },
    output: (command, arguments_) => {
      if (command === "ip") return arguments_.includes("route") ? "default via 192.0.2.1 dev eth0 proto dhcp\n" : "2: eth0    inet 192.0.2.108/24 brd 192.0.2.255 scope global eth0\n";
      if (arguments_[0] === "-G") return "user me\nhostname 192.0.2.7\nport 22\nhostkeyalias agents\n";
      return arguments_[0] === "-y" ? `${STORE_KEY} atomaut-monitoring-tunnel\n` : `# Host agents found: line 1\nagents ${SHIPPER_KEY}\n`;
    },
    fetchVector: async (path) => writeFileSync(path, "binary"),
    readsWholeJournal: () => true,
    settle: async () => {},
    scan: async () => "scan: 0 lines",
    viewerToken: async () => {},
    takeDashboards: () => {},
    say: (line) => void said.push(line),
    uid: 1234,
  };
  return { place, ran, said, seams };
}

test("--dry-run scans and changes nothing", async () => {
  const { place, ran, said, seams } = fakeHost();
  await install(optionsOf(["--role=store", "--tunnel-to=agents", "--dry-run"]), place, seams);
  assert.equal(said[0], "scan: 0 lines");
  assert.deepEqual(ran, []);
  assert.ok(!existsSync(place.dir) && !existsSync(place.unitDir) && !existsSync(join(place.sshDir, "monitoring-tunnel_ed25519")));
});

test("the store gets Vector, the stack and the tunnel, with a private password that is never said and is kept on a second install", async () => {
  const { place, ran, said, seams } = fakeHost();
  const options = optionsOf(["--role=store", "--tunnel-to=agents"]);
  await install(options, place, seams);
  const passwordFile = join(place.dir, "admin_password");
  const password = readFileSync(passwordFile, "utf8");
  assert.equal(statSync(passwordFile).mode & 0o777, 0o600);
  assert.ok(!said.join("\n").includes(password));
  assert.equal(readFileSync(join(place.dir, ".env"), "utf8"), "MONITORING_UID=1234\n");
  assert.ok(existsSync(join(place.dir, "grafana/dashboards/hosts-and-failures.json")));
  const tunnel = readFileSync(join(place.unitDir, "monitoring-tunnel.service"), "utf8");
  const script = readFileSync(join(place.dir, "tunnel.sh"), "utf8");
  assert.deepEqual(script.match(/(?<=-R )\S+/g), ["127.0.0.1:9428:127.0.0.1:9429", '"127.0.0.1:8428:$metrics_end"'], "the shipper reaches the write-only port and the read door, never the stores");
  assert.match(script, /^metrics_end=127\.0\.0\.1:8429\nif \[ -S "\$door" \]; then metrics_end=\$door; fi$/m);
  assert.ok(tunnel.includes(`ExecStart=/bin/sh "${place.dir}/tunnel.sh"`));
  assert.match(readFileSync(join(place.dir, "receive.yaml"), "utf8"), /address: "127\.0\.0\.1:9429"[\s\S]*address: "127\.0\.0\.1:8429"/);
  const unit = readFileSync(join(place.unitDir, "monitoring-vector.service"), "utf8");
  assert.equal(unit, collectorUnit({ directory: place.dir, isReceiving: true }));
  assert.equal(tunnel, serviceText("monitoring-tunnel.service", { DIR: place.dir, TARGET: "agents" }));
  assert.match(ran[0] ?? "", /^ssh-keygen -q -t ed25519 -N {2}-C atomaut-monitoring-tunnel -f .*monitoring-tunnel_ed25519$/);
  assert.match(ran[1] ?? "", /^sh .*tunnel\.sh check$/, "the way in is proven before Vector or the stack is touched");
  assert.ok(ran.some((line) => line.startsWith(`${place.dir}/vector.new validate`)));
  assert.ok(ran.includes("systemctl --user is-active monitoring-tunnel.service"));
  assert.ok(ran.some((line) => line.startsWith("docker compose --project-name atomaut-monitoring") && line.endsWith("up --detach --force-recreate")));
  assert.ok(ran.includes("systemctl --user restart monitoring-tunnel.service"));
  for (const file of ["store.owed", "compose.refused", "alerts.owed"]) writeFileSync(join(place.dir, file), "left by an update");
  await install(options, place, seams);
  assert.equal(readFileSync(passwordFile, "utf8"), password);
  assert.deepEqual(["store.owed", "compose.refused", "alerts.owed"].map((file) => existsSync(join(place.dir, file))), [false, false, false], "the installer started the store on the release's files (HEY-511, HEY-542)");
});

test("the store's install says the setting that lists its alerts on the board, and a token that cannot be made ends nothing", async () => {
  const made = fakeHost();
  await install(optionsOf(["--role=store"]), made.place, made.seams);
  assert.match(made.said.join("\n"), /tickets\.monitoring to \{"grafana":"http:\/\/127\.0\.0\.1:3300","tokenFile":"[^"]+viewer_token"/);
  const refused = fakeHost();
  await install(optionsOf(["--role=store"]), refused.place, { ...refused.seams, viewerToken: async () => { throw new Error("answered 401"); } });
  assert.match(refused.said.join("\n"), /No Viewer token for the board was made \(answered 401\)/);
});

test("a shipper gets Vector only", async () => {
  const { place, ran, seams } = fakeHost();
  await install(optionsOf(["--role=shipper"]), place, seams);
  assert.equal(readFileSync(join(place.unitDir, "monitoring-vector.service"), "utf8"), collectorUnit({ directory: place.dir, isReceiving: false }));
  assert.ok(!existsSync(join(place.unitDir, "monitoring-tunnel.service")));
  assert.ok(ran.every((line) => !line.startsWith("docker")));
});

test("the tunnel's files are its own: the login ssh would use, the key and the pinned host key, with ~/.ssh/config never written", async () => {
  const { place, seams } = fakeHost();
  await install(optionsOf(["--role=store", "--tunnel-to=agents"]), place, seams);
  const config = readFileSync(join(place.dir, "tunnel.ssh_config"), "utf8");
  const key = join(place.sshDir, "monitoring-tunnel_ed25519");
  for (const line of ["HostName 192.0.2.7", "User me", "Port 22", "HostKeyAlias agents", "StrictHostKeyChecking yes", "ServerAliveInterval 15", `IdentityFile "${key}"`]) {
    assert.ok(config.includes(`  ${line}\n`), line);
  }
  assert.equal(readFileSync(join(place.dir, "tunnel.known_hosts"), "utf8"), `agents ${SHIPPER_KEY}\n`);
  assert.equal(readFileSync(join(place.dir, "tunnel.address"), "utf8"), "192.0.2.9\n", "the address that worked in the trial");
  assert.ok(!existsSync(join(place.sshDir, "config")));
});

test("an existing key is kept, and the host key the tunnel holds wins over known_hosts, and a given one over both", async () => {
  const { place, ran, seams } = fakeHost();
  const key = join(place.sshDir, "monitoring-tunnel_ed25519");
  writeFileSync(key, "the key on the store");
  await install(optionsOf(["--role=store", "--tunnel-to=agents", "--host-key=ssh-ed25519 AAAAgiven root@agents"]), place, seams);
  assert.equal(readFileSync(key, "utf8"), "the key on the store");
  assert.ok(ran.every((line) => !line.startsWith("ssh-keygen")));
  const pinned = () => readFileSync(join(place.dir, "tunnel.known_hosts"), "utf8");
  assert.equal(pinned(), "agents ssh-ed25519 AAAAgiven\n");
  await install(optionsOf(["--role=store", "--tunnel-to=agents"]), place, seams);
  assert.equal(pinned(), "agents ssh-ed25519 AAAAgiven\n");
});

test("a pin the tunnel holds under another host's name is not used for a new --tunnel-to", async () => {
  const { place, seams } = fakeHost();
  await install(optionsOf(["--role=store", "--tunnel-to=agents", "--host-key=ssh-ed25519 AAAAold"]), place, seams);
  const output = (command: string, arguments_: readonly string[]) => {
    if (arguments_[0] === "-G") return "user me\nhostname other\nport 22\n";
    return arguments_[0] === "-F" ? "other ssh-ed25519 AAAAother\n" : seams.output(command, arguments_);
  };
  await install(optionsOf(["--role=store", "--tunnel-to=other"]), place, { ...seams, output });
  assert.equal(readFileSync(join(place.dir, "tunnel.known_hosts"), "utf8"), "other ssh-ed25519 AAAAother\n");
});

test("an existing key with a comment of several words is used", async () => {
  const { place, seams } = fakeHost();
  const output = (command: string, arguments_: readonly string[]) => (arguments_[0] === "-y" ? `${STORE_KEY} monitoring tunnel (ai)\n` : seams.output(command, arguments_));
  await install(optionsOf(["--role=store", "--tunnel-to=agents"]), place, { ...seams, output });
  assert.ok(existsSync(join(place.dir, "tunnel.sh")));
});

test("a target reached through a proxy is refused, and the message says why", async () => {
  const { place, seams } = fakeHost();
  const output = (command: string, arguments_: readonly string[]) => (arguments_[0] === "-G" ? `${seams.output(command, arguments_)}proxyjump bastion\n` : seams.output(command, arguments_));
  await assert.rejects(install(optionsOf(["--role=store", "--tunnel-to=agents"]), place, { ...seams, output }), /through a proxy/);
  assert.ok(!existsSync(place.dir));
});

test("a shipper whose lines cannot be printed installs nothing, and a host key with a long comment can be printed", async () => {
  const unreadable = fakeHost();
  writeFileSync(unreadable.place.hostKeyFile, "not a key\n");
  await assert.rejects(install(optionsOf(["--role=shipper", `--tunnel-key=${STORE_KEY}`]), unreadable.place, unreadable.seams), /one ssh-ed25519 public key/);
  assert.ok(!existsSync(unreadable.place.dir) && !existsSync(unreadable.place.unitDir));
  const commented = fakeHost();
  writeFileSync(commented.place.hostKeyFile, `${SHIPPER_KEY} the host's (own) key\n`);
  await install(optionsOf(["--role=shipper", `--tunnel-key=${STORE_KEY}`]), commented.place, commented.seams);
  assert.match(commented.said.join("\n"), new RegExp(`--host-key="${SHIPPER_KEY}"`));
});

test("with no host key to pin, the shipper's command is printed and nothing of the install is written: a scanned key is never trusted", async () => {
  const { place, ran, said, seams } = fakeHost();
  writeFileSync(join(place.sshDir, "known_hosts"), "");
  const output = (command: string, arguments_: readonly string[]) => {
    if (arguments_[0] === "-F") throw new Error("not found");
    return seams.output(command, arguments_);
  };
  await assert.rejects(install(optionsOf(["--role=store", "--tunnel-to=agents"]), place, { ...seams, output }), /no host key of agents is pinned/);
  assert.equal(said.at(-1), `On the shipper (agents) run:\nnode ~/.atomaut/tool/current/src/monitoring/install.ts --role=shipper --tunnel-key="${STORE_KEY}"`);
  assert.ok(!existsSync(place.dir) && !existsSync(place.unitDir));
  assert.ok(ran.every((line) => !(line.startsWith("sh ") || line.startsWith("docker"))));
});

test("the shipper gets the release script, and prints the authorized_keys line and the store's command word for word", async () => {
  const { place, said, seams } = fakeHost();
  await install(optionsOf(["--role=shipper", `--tunnel-key=${STORE_KEY} me@store`]), place, seams);
  const script = join(place.dir, "release-tunnel.sh");
  assert.equal(statSync(script).mode & 0o111, 0o111);
  const [, line, , command] = (said.find((text) => text.startsWith("Add this line")) ?? "").split("\n", 4);
  assert.equal(line, `restrict,port-forwarding,permitlisten="127.0.0.1:9428",permitlisten="127.0.0.1:8428",permitopen="127.0.0.1:1",from="192.0.2.0/24",command="${script}" ${STORE_KEY} atomaut-monitoring-tunnel`);
  assert.equal(command, `node ~/.atomaut/tool/current/src/monitoring/install.ts --role=store --tunnel-to=${userInfo().username}@<this host's address> --host-key="${SHIPPER_KEY}"`);
  assert.ok(!existsSync(join(place.sshDir, "authorized_keys")), "printed, never written");
  const user = userInfo().username;
  assert.deepEqual(said.join("\n").split("\n").slice(-4), [
    `To stop this key from creating Unix sockets here, which authorized_keys cannot do, run this as a user with sudo. It applies to every SSH login of ${user}:`,
    String.raw`printf 'Match User ${user}\n    AllowStreamLocalForwarding local\n' | sudo tee /etc/ssh/sshd_config.d/60-atomaut-monitoring.conf && sudo sshd -t && sudo systemctl reload ssh`,
    `Then this must print "allowstreamlocalforwarding local":`,
    `sudo sshd -T -C user=${user},host=localhost,addr=127.0.0.1 | grep -i allowstreamlocalforwarding`,
  ]);
});

test("a user name that sshd or a shell would read as more than one plain name is refused", () => {
  assert.equal(socketBlock("first.last-2_x"), "Match User first.last-2_x\n    AllowStreamLocalForwarding local\n");
  for (const user of ["a b", "a'b", 'a"b', "a,b", "a*", "a?", "!a", "-a", "a\nb", ""]) assert.throws(() => socketBlock(user), /user name/, user);
});

test("the from= of the line that already holds the key stays on the printed line, and authorized_keys is left as it was", async () => {
  const { place, said, seams } = fakeHost();
  const file = join(place.sshDir, "authorized_keys");
  const held = `# from="1.2.3.4" ${STORE_KEY}\nfrom="5.6.7.8" ssh-ed25519 AAAAanother\nrestrict,from="192.0.2.61,203.0.113.0/24",command="/bin/true" ${STORE_KEY} old\n`;
  writeFileSync(file, held);
  await install(optionsOf(["--role=shipper", `--tunnel-key=${STORE_KEY}`]), place, seams);
  assert.match(said.join("\n"), /,from="192\.0\.2\.61,203\.0\.113\.0\/24",command=/);
  assert.equal(readFileSync(file, "utf8"), held);
});

test("a shipper with no from= to keep and no network to name installs nothing", async () => {
  const { place, seams } = fakeHost();
  const output = (command: string, arguments_: readonly string[]) => (command === "ip" ? "" : seams.output(command, arguments_));
  await assert.rejects(install(optionsOf(["--role=shipper", `--tunnel-key=${STORE_KEY}`]), place, { ...seams, output }), /from=/);
  assert.ok(!existsSync(place.dir));
});

test("a key option that is not exactly one public key, or is on the other role, is refused", () => {
  const bad = ["ssh-ed25519 AAAA\nssh-ed25519 BBBB", 'command="x" ssh-ed25519 AAAA', "ssh-rsa AAAA", 'ssh-ed25519 AAAA a"b', "ssh-ed25519 AAAA\n"];
  for (const value of bad) {
    assert.throws(() => optionsOf(["--role=shipper", `--tunnel-key=${value}`]), /one ssh-ed25519 public key/, value);
    assert.throws(() => optionsOf(["--role=store", "--tunnel-to=agents", `--host-key=${value}`]), /one ssh-ed25519 public key/, value);
  }
  assert.throws(() => optionsOf(["--role=shipper", `--host-key=${SHIPPER_KEY}`]), /store only/);
  assert.throws(() => optionsOf(["--role=store", `--host-key=${SHIPPER_KEY}`]), /--tunnel-to/);
  assert.throws(() => optionsOf(["--role=store", `--tunnel-key=${STORE_KEY}`]), /shipper only/);
  assert.throws(() => authorizedKeysLine({ dir: "/home/a b", key: STORE_KEY, from: "203.0.113.0/24" }), /space or a quote/);
});

test("--uninstall removes the services and containers and leaves the data", async () => {
  const { place, ran, seams } = fakeHost();
  await install(optionsOf(["--role=store"]), place, seams);
  ran.length = 0;
  await install(optionsOf(["--role=shipper", "--uninstall"]), place, seams);
  assert.ok(!existsSync(join(place.unitDir, "monitoring-vector.service")));
  assert.ok(existsSync(join(place.dir, "admin_password")) && existsSync(join(place.dir, "vector-data")));
  const down = ran.find((line) => line.startsWith("docker"));
  assert.ok(down?.endsWith(" down"), "the wrong role still removes the containers, and with no --volumes the stored data stays");
});

test("a journal this user cannot read whole, or no way in for the tunnel, is refused before anything is written", async () => {
  const blind = fakeHost();
  await assert.rejects(install(optionsOf(["--role=shipper"]), blind.place, { ...blind.seams, readsWholeJournal: () => false }), /whole journal/);
  const shut = fakeHost();
  const run = (command: string, arguments_: readonly string[]) => {
    if (command === "sh") throw new Error("Permission denied (publickey)");
    shut.seams.run(command, arguments_);
  };
  await assert.rejects(install(optionsOf(["--role=store", "--tunnel-to=agents"]), shut.place, { ...shut.seams, run }), /does not get into agents/);
  assert.match(shut.said.join("\n"), /Permission denied \(publickey\)/);
  assert.ok(shut.said.join("\n").includes(`--role=shipper --tunnel-key="${STORE_KEY}"`));
  assert.ok(!existsSync(blind.place.dir) && !existsSync(shut.place.dir));
});

test("a configuration Vector refuses never replaces the one that runs", async () => {
  const { place, seams } = fakeHost();
  await install(optionsOf(["--role=shipper"]), place, seams);
  writeFileSync(join(place.dir, "vector.yaml"), "the running one");
  await assert.rejects(install(optionsOf(["--role=shipper"]), place, { ...seams, run: throwingRun }), /invalid configuration/);
  assert.equal(readFileSync(join(place.dir, "vector.yaml"), "utf8"), "the running one");
});

test("a service that does not stay up fails the install, which never says Installed", async () => {
  const { place, said, seams } = fakeHost();
  await assert.rejects(install(optionsOf(["--role=shipper"]), place, { ...seams, run: failingIsActiveRun }), /activating/);
  assert.ok(said.every((line) => !line.startsWith("Installed")));
});

test("a second install of the store without --tunnel-to takes the tunnel away, so it does not lead to a door that is gone", async () => {
  const { place, ran, seams } = fakeHost();
  await install(optionsOf(["--role=store", "--tunnel-to=agents"]), place, seams);
  await install(optionsOf(["--role=store"]), place, seams);
  assert.ok(ran.includes("systemctl --user disable --now monitoring-tunnel.service"));
  assert.ok(!existsSync(join(place.unitDir, "monitoring-tunnel.service")));
});

test("the store with a tunnel gets the read door, with its floor, answering before the tunnel starts, and --uninstall takes both away (HEY-592)", async () => {
  const { place, ran, seams } = fakeHost();
  await install(optionsOf(["--role=store", "--tunnel-to=agents"]), place, seams);
  const floor = join(place.dir, "read-door.since");
  assert.equal(readFileSync(join(place.unitDir, "monitoring-door.service"), "utf8"), doorUnit(place.dir));
  assert.ok(existsSync(floor));
  const at = (words: string) => ran.findIndex((line) => line.endsWith(words));
  const order = [at("restart monitoring-door.service"), at(`probe-program.ts ${place.dir}/read-door.sock`), at("restart monitoring-tunnel.service")];
  assert.deepEqual(order, order.toSorted((a, b) => a - b), ran.join("\n"));
  assert.ok(!order.includes(-1), ran.join("\n"));
  assert.ok(ran.includes("systemctl --user is-active monitoring-door.service"));
  await install(optionsOf(["--role=store", "--uninstall"]), place, seams);
  assert.deepEqual([existsSync(floor), existsSync(join(place.unitDir, "monitoring-door.service"))], [false, false]);
  assert.ok(ran.includes("systemctl --user disable --now monitoring-door.service"));
});

test("a door that does not answer is stopped and fails the install, after the tunnel was started without it (HEY-592)", async () => {
  const { place, ran, seams } = fakeHost();
  const run = (command: string, arguments_: readonly string[]) => {
    seams.run(command, arguments_);
    if (command === process.execPath) throw new Error("the door did not answer");
  };
  await assert.rejects(install(optionsOf(["--role=store", "--tunnel-to=agents"]), place, { ...seams, run }), /the door did not answer/);
  assert.ok(ran.indexOf("systemctl --user stop monitoring-door.service") < ran.indexOf("systemctl --user restart monitoring-tunnel.service"), ran.join("\n"));
  assert.ok(ran.includes("systemctl --user restart monitoring-tunnel.service"));
});

test("--uninstall --dry-run names what it would remove and removes nothing", async () => {
  const { place, ran, said, seams } = fakeHost();
  await install(optionsOf(["--role=store"]), place, seams);
  ran.length = 0;
  await install(optionsOf(["--role=store", "--uninstall", "--dry-run"]), place, seams);
  assert.equal(said.at(-1), "--dry-run: nothing was changed. It would remove monitoring-vector.service, the containers.");
  assert.deepEqual(ran, []);
  assert.ok(existsSync(join(place.unitDir, "monitoring-vector.service")));
});

test("an archive that is not the pinned one installs nothing", async () => {
  const path = join(temporaryDirectory("monitoring-vector-"), "vector");
  await assert.rejects(fetchVector(path, async () => Buffer.from("not vector"), "x64"), /not the pinned/);
  assert.ok(!existsSync(path));
  await assert.rejects(fetchVector(path, async () => Buffer.alloc(0), "riscv64"), /no Vector archive is pinned/);
});

const rulesIn = (text: string): Rule[] => (parse(text, { merge: true }) as RuleFile).groups.flatMap((group) => group.rules);

test("each listed unit has a rule that fires when it has no Finished line within its time", () => {
  const rules = rulesIn(missedRunRules());
  assert.deepEqual(rules.map((rule) => rule.uid), expectedRuns().map(({ unit }) => `should-run-${unit}`));
  const [rule] = rulesIn(missedRunRules([{ unit: "trace-weekly", within: "8d" }]));
  assert.equal(rule?.data[0]?.relativeTimeRange?.from, 30 * 86_400, "the query sees only its range: the unit's last success may be long before `within`");
  const expression = rule?.data[0]?.model.expr ?? "";
  const asked = [String.raw`-trace-weekly\\.service$"`, "count() if (_time:30d offset 8d) older", 'event:=started _msg:~"^Finished " _time:8d', "filter older:>0 successes:=0"];
  for (const part of asked) assert.ok(expression.includes(part), `${part} in ${expression}`);
  assert.match(expression, /\^\[A-Za-z0-9_\.-\]\+-trace-weekly/, "a project prefix may hold dots and hyphens");
});

test("a time that is not hours or days is refused, not read as zero", () => {
  assert.throws(() => missedRunRules([{ unit: "board-report", within: "26 hours" }]), /board-report is within 26 hours/);
});

test("no rule fires for want of data, and the four reasons are all there", () => {
  const written = rulesIn(readFileSync(join(MONITORING_DIR, "grafana/provisioning/alerting/rules.yaml"), "utf8"));
  assert.deepEqual(written.map((rule) => rule.uid), ["unit-keeps-failing", "line-keeps-failing", "new-and-repeats", "far-above-usual"]);
  for (const rule of [...written, ...rulesIn(missedRunRules())]) assert.equal(rule.noDataState, "OK", rule.uid);
});

test("an install writes the fourth rule's file beside the others", async () => {
  const directory = temporaryDirectory("store-files-");
  writeStoreFiles(directory, 1000);
  const alerting = join(directory, "grafana/provisioning/alerting");
  assert.ok(existsSync(join(alerting, "rules.yaml")));
  assert.equal(readFileSync(join(alerting, "should-have-run.yaml"), "utf8"), missedRunRules());
});

test("a unit taken off the list has its rule deleted on the next install, and on the one after", () => {
  const directory = temporaryDirectory("removed-rules-");
  const file = join(directory, "grafana/provisioning/alerting/should-have-run.yaml");
  writeStoreFiles(directory, 1000);
  writeFileSync(file, missedRunRules([...expectedRuns(), { unit: "gone", within: "2h" }]));
  const deletedByAnInstall = () => {
    writeStoreFiles(directory, 1000);
    return (parse(readFileSync(file, "utf8")) as RuleDeletions).deleteRules?.map(({ uid }) => uid);
  };
  assert.deepEqual([deletedByAnInstall(), deletedByAnInstall()], [["should-run-gone"], ["should-run-gone"]]);
});

test(`a failing unit that wrote no line does not read as "No unit is failing", which is the empty table's text`, () => {
  const dashboard = JSON.parse(readFileSync(join(MONITORING_DIR, "grafana/dashboards/hosts-and-failures.json"), "utf8")) as Dashboard;
  const overrides = dashboard.panels.find((panel) => panel.title.startsWith("Units failing now"))?.fieldConfig.overrides ?? [];
  const noValue = overrides.find((override) => override.matcher.options === "last_line")?.properties.find((property) => property.id === "noValue");
  assert.equal(noValue?.value, "It wrote no line of its own");
});

/** The minutes the `store` of the compose file keeps an idle connection, as its own flag says. */
const idleMinutesOf = (store: Service): number => Number(/^-http\.idleConnTimeout=(\d+)m$/m.exec((store.command ?? []).join("\n"))?.[1]);

test("HEY-364: both stores keep an idle connection longer than the 90 s Vector keeps one", () => {
  const { victorialogs, victoriametrics } = compose.services;
  for (const store of [victorialogs, victoriametrics]) assert.ok(idleMinutesOf(store) * 60 > 90, (store.command ?? []).join(" "));
});

const unreadable = () => { throw new Error("HTTP 502"); };
const refusedDashboards = () => { throw new Error("example/shop grafana/a.json is refused"); };

test("HEY-497: a second install keeps the projects' dashboards when the code host cannot be read, and replaces atomaut's", async () => {
  const { place, said, seams } = fakeHost();
  await install(optionsOf(["--role=store"]), place, seams);
  const folder = join(place.dir, "grafana/dashboards");
  const project = join(folder, "projects/example/shop/a.json");
  mkdirSync(dirname(project), { recursive: true });
  writeFileSync(project, JSON.stringify({ uid: "a", title: "A", panels: [] }));
  writeFileSync(join(folder, "copied.json"), "{}");
  writeFileSync(join(folder, "hosts-and-failures.json"), "old");
  const take = (to: Place) => refreshDashboards({ place: to, seams: { repositories: () => ["example/shop"], files: () => [], code: () => ({ rows: { treeFilesOf: unreadable, rawFileTextOf: unreadable }, run: unreadable }), say: seams.say } });
  await install(optionsOf(["--role=store"]), place, { ...seams, takeDashboards: take });
  assert.ok(existsSync(project));
  assert.equal(existsSync(join(folder, "copied.json")), false);
  assert.notEqual(readFileSync(join(folder, "hosts-and-failures.json"), "utf8"), "old");
  assert.ok(said.some((line) => line.startsWith("cannot read grafana/ of example/shop: HTTP 502")), said.join("\n"));
});

test("HEY-497: a dashboard the install refuses is said and does not fail it, and a shipper takes none", async () => {
  const store = fakeHost();
  await install(optionsOf(["--role=store"]), store.place, { ...store.seams, takeDashboards: refusedDashboards });
  assert.ok(store.said.includes("COULD NOT INSTALL the dashboards: example/shop grafana/a.json is refused"), store.said.join("\n"));
  const shipper = fakeHost();
  await install(optionsOf(["--role=shipper"]), shipper.place, { ...shipper.seams, takeDashboards: () => assert.fail("asked") });
});
