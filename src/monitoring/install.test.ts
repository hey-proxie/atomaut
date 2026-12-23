import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { fetchVector, install, optionsOf, writeStoreFiles, type Place, type Seams } from "./install.ts";
import { MONITORING_DIR, secretPatterns } from "./journal.ts";
import { holdsNoSecret, receiveConfig, serviceText, shouldHaveRun, shouldHaveRunRules, vectorConfig } from "./render.ts";

interface Service {
  image: string;
  ports: string[];
  mem_limit: string;
  memswap_limit: string;
  command?: string[];
  environment?: Record<string, string>;
  logging: { driver: string };
}

const compose = parse(readFileSync(join(MONITORING_DIR, "compose.yaml"), "utf8"), { merge: true }) as { services: Record<string, Service> };
const services = Object.values(compose.services);
const megabytesOf = (limit: string): number => Number(/^(\d+)[mM]$/.exec(limit)?.[1] ?? Number.NaN);

test("every published port is on 127.0.0.1", () => {
  const ports = services.flatMap((service) => service.ports);
  assert.equal(ports.length, 3);
  for (const port of ports) assert.match(port, /^127\.0\.0\.1:/);
});

test("the memory limits of the stack and Vector add up to at most 1280 MB, with no swap beyond them", () => {
  const vector = /^MemoryMax=(\S+)$/m.exec(serviceText("monitoring-vector.service", { DIR: "/d", RECEIVE: "" }))?.[1] ?? "";
  const total = services.reduce((sum, service) => sum + megabytesOf(service.mem_limit), megabytesOf(vector));
  assert.ok(total <= 1280, `${total} MB`);
  for (const service of services) assert.equal(service.memswap_limit, service.mem_limit);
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
  const posted = new URL(/endpoint: "(.+)"/.exec(vectorConfig("/d", secretPatterns()))?.[1] ?? "").pathname;
  const door = parse(receiveConfig()) as { sources: { received_metrics: { path: string } } };
  assert.equal(door.sources.received_metrics.path, posted);
});

test("Vector reads the current boot only, which it accepts on every systemd version", () => {
  const config = parse(vectorConfig("/d", secretPatterns())) as { sources: { journal: { current_boot_only: boolean } } };
  assert.equal(config.sources.journal.current_boot_only, true);
});

test("a template with a value missing is refused", () => {
  assert.throws(() => serviceText("monitoring-tunnel.service", {}), /nothing to put in @TARGET@/);
});

test("the ssh target of the tunnel cannot be an option or a second word, and only the store has one", () => {
  assert.equal(optionsOf(["--role=store", "--tunnel-to=me@agents"]).tunnelTo, "me@agents");
  assert.throws(() => optionsOf(["--role=store", "--tunnel-to=-oProxyCommand=x"]), /ssh target/);
  assert.throws(() => optionsOf(["--role=store", "--tunnel-to=agents rm"]), /ssh target/);
  assert.throws(() => optionsOf(["--role=shipper", "--tunnel-to=agents"]), /store only/);
  assert.throws(() => optionsOf([]), /usage:/);
});

function fakeHost() {
  const root = tmpDir("monitoring-install-");
  const place: Place = { dir: join(root, "install"), unitDir: join(root, "units") };
  const ran: string[] = [];
  const said: string[] = [];
  const seams: Seams = {
    run: (command, args) => void ran.push([command, ...args].join(" ")),
    fetchVector: async (path) => writeFileSync(path, "binary"),
    readsWholeJournal: () => true,
    settle: async () => {},
    scan: async () => "scan: 0 lines",
    viewerToken: async () => {},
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
  assert.ok(!existsSync(place.dir) && !existsSync(place.unitDir));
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
  assert.deepEqual(tunnel.match(/(?<=-R )\S+/g), ["127.0.0.1:9428:127.0.0.1:9429", "127.0.0.1:8428:127.0.0.1:8429"], "the shipper reaches the write-only ports, never the stores");
  assert.match(readFileSync(join(place.dir, "receive.yaml"), "utf8"), /address: "127\.0\.0\.1:9429"[\s\S]*address: "127\.0\.0\.1:8429"/);
  assert.match(readFileSync(join(place.unitDir, "monitoring-vector.service"), "utf8"), /--config "[^"]+\/receive\.yaml"$/m);
  assert.equal(ran[0], "ssh -o BatchMode=yes agents true");
  assert.ok(ran.some((line) => line.startsWith(`${place.dir}/vector.new validate`)));
  assert.ok(ran.includes("systemctl --user is-active monitoring-tunnel.service"));
  assert.ok(ran.some((line) => line.startsWith("docker compose --project-name atomaut-monitoring") && line.endsWith("up --detach --force-recreate")));
  assert.ok(ran.includes("systemctl --user restart monitoring-tunnel.service"));
  await install(options, place, seams);
  assert.equal(readFileSync(passwordFile, "utf8"), password);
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
  assert.ok(existsSync(join(place.unitDir, "monitoring-vector.service")));
  assert.ok(!existsSync(join(place.unitDir, "monitoring-tunnel.service")));
  assert.ok(!ran.some((line) => line.startsWith("docker")));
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
  const run = () => { throw new Error("Permission denied (publickey)"); };
  await assert.rejects(install(optionsOf(["--role=store", "--tunnel-to=agents"]), shut.place, { ...shut.seams, run }), /publickey/);
  assert.ok(!existsSync(blind.place.dir) && !existsSync(shut.place.dir));
});

test("a configuration Vector refuses never replaces the one that runs", async () => {
  const { place, seams } = fakeHost();
  await install(optionsOf(["--role=shipper"]), place, seams);
  writeFileSync(join(place.dir, "vector.yaml"), "the running one");
  const run = () => { throw new Error("invalid configuration"); };
  await assert.rejects(install(optionsOf(["--role=shipper"]), place, { ...seams, run }), /invalid configuration/);
  assert.equal(readFileSync(join(place.dir, "vector.yaml"), "utf8"), "the running one");
});

test("a service that does not stay up fails the install, which never says Installed", async () => {
  const { place, said, seams } = fakeHost();
  const run = (command: string, args: readonly string[]) => { if (args.includes("is-active")) throw new Error(`${command}: activating`); };
  await assert.rejects(install(optionsOf(["--role=shipper"]), place, { ...seams, run }), /activating/);
  assert.ok(!said.some((line) => line.startsWith("Installed")));
});

test("a second install of the store without --tunnel-to takes the tunnel away, so it does not lead to a door that is gone", async () => {
  const { place, ran, seams } = fakeHost();
  await install(optionsOf(["--role=store", "--tunnel-to=agents"]), place, seams);
  await install(optionsOf(["--role=store"]), place, seams);
  assert.ok(ran.includes("systemctl --user disable --now monitoring-tunnel.service"));
  assert.ok(!existsSync(join(place.unitDir, "monitoring-tunnel.service")));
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
  const path = join(tmpDir("monitoring-vector-"), "vector");
  await assert.rejects(fetchVector(path, async () => Buffer.from("not vector"), "x64"), /not the pinned/);
  assert.ok(!existsSync(path));
  await assert.rejects(fetchVector(path, async () => Buffer.alloc(0), "riscv64"), /no Vector archive is pinned/);
});

interface Rule {
  uid: string;
  noDataState: string;
  data: { relativeTimeRange?: { from: number }; model: { expr?: string } }[];
}

const rulesIn = (text: string): Rule[] => (parse(text, { merge: true }) as { groups: { rules: Rule[] }[] }).groups.flatMap((group) => group.rules);

test("each listed unit has a rule that fires when it has no Finished line within its time", () => {
  const rules = rulesIn(shouldHaveRunRules());
  assert.deepEqual(rules.map((rule) => rule.uid), shouldHaveRun().map(({ unit }) => `should-run-${unit}`));
  const [rule] = rulesIn(shouldHaveRunRules([{ unit: "trace-weekly", within: "8d" }]));
  assert.equal(rule?.data[0]?.relativeTimeRange?.from, 30 * 86_400, "the query sees only its range: the unit's last success may be long before `within`");
  const expr = rule?.data[0]?.model.expr ?? "";
  const asked = ['-trace-weekly\\\\.service$"', "count() if (_time:30d offset 8d) older", 'event:=started _msg:~"^Finished " _time:8d', "filter older:>0 successes:=0"];
  for (const part of asked) assert.ok(expr.includes(part), `${part} in ${expr}`);
  assert.match(expr, /\^\[A-Za-z0-9_\.-\]\+-trace-weekly/, "a project prefix may hold dots and hyphens");
});

test("a time that is not hours or days is refused, not read as zero", () => {
  assert.throws(() => shouldHaveRunRules([{ unit: "board-report", within: "26 hours" }]), /board-report is within 26 hours/);
});

test("no rule fires for want of data, and the four reasons are all there", () => {
  const written = rulesIn(readFileSync(join(MONITORING_DIR, "grafana/provisioning/alerting/rules.yaml"), "utf8"));
  assert.deepEqual(written.map((rule) => rule.uid), ["unit-keeps-failing", "line-keeps-failing", "new-and-repeats", "far-above-usual"]);
  for (const rule of [...written, ...rulesIn(shouldHaveRunRules())]) assert.equal(rule.noDataState, "OK", rule.uid);
});

test("an install writes the fourth rule's file beside the others", async () => {
  const directory = tmpDir("store-files-");
  writeStoreFiles(directory, 1000);
  const alerting = join(directory, "grafana/provisioning/alerting");
  assert.ok(existsSync(join(alerting, "rules.yaml")));
  assert.equal(readFileSync(join(alerting, "should-have-run.yaml"), "utf8"), shouldHaveRunRules());
});

test("a unit taken off the list has its rule deleted on the next install, and on the one after", () => {
  const directory = tmpDir("removed-rules-");
  const file = join(directory, "grafana/provisioning/alerting/should-have-run.yaml");
  writeStoreFiles(directory, 1000);
  writeFileSync(file, shouldHaveRunRules([...shouldHaveRun(), { unit: "gone", within: "2h" }]));
  const deletedByAnInstall = () => {
    writeStoreFiles(directory, 1000);
    return (parse(readFileSync(file, "utf8")) as { deleteRules?: { uid: string }[] }).deleteRules?.map(({ uid }) => uid);
  };
  assert.deepEqual([deletedByAnInstall(), deletedByAnInstall()], [["should-run-gone"], ["should-run-gone"]]);
});

test("a failing unit that wrote no line does not read as \"No unit is failing\", which is the empty table's text", () => {
  interface Override {
    matcher: { options: string };
    properties: { id: string; value: unknown }[];
  }
  const dashboard = JSON.parse(readFileSync(join(MONITORING_DIR, "grafana/dashboards/hosts-and-failures.json"), "utf8")) as { panels: { title: string; fieldConfig: { overrides: Override[] } }[] };
  const overrides = dashboard.panels.find((panel) => panel.title.startsWith("Units failing now"))?.fieldConfig.overrides ?? [];
  const noValue = overrides.find((override) => override.matcher.options === "last_line")?.properties.find((property) => property.id === "noValue");
  assert.equal(noValue?.value, "It wrote no line of its own");
});
