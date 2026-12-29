/** HEY-592: the read door has no route to a store's writing or deleting endpoints, says each cut, hides each secret and reads no line from before its floor. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { KEY_BLOCKS, lineWith, MADE_UP_SECRETS, MORE_SECRET_LINES, ORDINARY_LINES } from "../secrets.test.support.ts";
import { ago, figureStore, jsonLines, logStore, NOW, rig, statusOf } from "./door.test.support.ts";
import type { Answered, Asking, Rig, StoredLine } from "./door.test.types.ts";

const ERRORS = "/read/v1/errors";
const LINES = "/read/v1/lines";
const FIGURES = "/read/v1/figures";
const DAY = 86_400_000;
const GITHUB_TOKEN = MADE_UP_SECRETS["github-token"] ?? "";
const linesOf = (count: number, text = "an ordinary error"): StoredLine[] => Array.from({ length: count }, (_, at) => ({ time: ago(60_000 + at), text: `${text} ${at}` }));
const series = (label: string, points = 2) => ({ metric: { name: label }, values: Array.from({ length: points }, (_, at) => [at, "1"]) });
const sorted = (texts: readonly string[]): string[] => texts.toSorted((one, two) => one.localeCompare(two));
const readLines = async (stored: readonly StoredLine[], parameters: Record<string, string> = {}) => {
  const door = await rig({ logs: logStore(stored) });
  return door.read(LINES, parameters);
};
const bytesOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value));

/** Each of `methods` on each of `paths` of `door` is answered with `status`. */
async function assertStatus(door: Rig, status: number, { paths, methods }: Asking): Promise<void> {
  const asked = paths.flatMap((path) => methods.map((method) => ({ method, path })));
  const got = await Promise.all(asked.map(async ({ method, path }) => `${method} ${path} ${await statusOf(door.url, method, path)}`));
  assert.deepEqual(got, asked.map(({ method, path }) => `${method} ${path} ${status}`));
}

async function assertRefused(door: Rig, path: string, parameters: Record<string, string>): Promise<void> {
  const { status } = await door.read(path, parameters);
  assert.equal(status, 400, JSON.stringify(parameters));
}

describe("what the door refuses", () => {
  const FORBIDDEN = ["/delete/run_task", "/delete/stop_task", "/insert/jsonline", "/internal/force_flush", "/internal/force_merge", "/api/v1/admin/tsdb/delete_series", "/api/v1/import", "/snapshot/create",
    "/select/logsql/query", "/api/v1/query"];
  const VARIANTS = ["/read/v1/../../delete/run_task", "/read/v1/%2e%2e/delete/run_task", "//read/v1/errors", "/read//v1/lines", "/read/v1/errors/", "/read/v1/errors/..", "http://127.0.0.1/read/v1/errors", "/api/v1/write/../admin"];

  test("a writing or deleting endpoint of a store, by any method, and no store sees a request", async () => {
    const door = await rig();
    await assertStatus(door, 404, { paths: [...FORBIDDEN, ...VARIANTS], methods: ["GET", "POST", "PUT", "DELETE"] });
    await assertStatus(door, 405, { paths: ["/read/v1", ERRORS, LINES, FIGURES], methods: ["POST", "DELETE", "PUT", "HEAD"] });
    await assertStatus(door, 405, { paths: ["/api/v1/write"], methods: ["GET"] });
    assert.equal(door.logs.length + door.metrics.length + door.collector.length, 0);
  });

  test("the probe answers without asking a store", async () => {
    const door = await rig();
    const { status, body } = await door.read("/read/v1");
    assert.deepEqual([status, body], [200, { door: 1 }]);
    assert.equal(door.logs.length + door.metrics.length, 0);
  });

  test("a shipper's figures arrive at the collector byte for byte, on its path alone, and at no store", async () => {
    const door = await rig();
    const body = Buffer.from([0, 255, 13, 10, 128, 7]);
    const response = await fetch(`${door.url}/api/v1/write?extra=1`, { method: "POST", body, headers: { "content-encoding": "snappy", "content-type": "application/x-protobuf", authorization: "not passed on" } });
    assert.equal(response.status, 204);
    const [got] = door.collector;
    assert.deepEqual([got?.method, got?.path, got?.body], ["POST", "/api/v1/write", body]);
    assert.deepEqual([got?.headers["content-encoding"], got?.headers["content-type"], got?.headers.authorization], ["snappy", "application/x-protobuf", undefined]);
    assert.equal(door.logs.length + door.metrics.length, 0);
  });

  test("a shipper is told when the collector cannot be reached, so that it sends its figures again", async () => {
    const door = await rig({ write: "http://127.0.0.1:9" });
    const response = await fetch(`${door.url}/api/v1/write`, { method: "POST", body: "figures" });
    assert.equal(response.status, 502);
  });

  test("a line is answered with its time, host, unit, level and text", async () => {
    const door = await rig({ logs: logStore([{ time: ago(1000), text: "one" }]) });
    const { body } = await door.read(LINES);
    assert.deepEqual(body.lines, [{ time: ago(1000), host: "agents", unit: "a.service", level: "error", text: "one" }]);
  });

  test("a field that tries to add to the query is refused or stays literal", async () => {
    const door = await rig();
    const bad: Record<string, string>[] = [{ host: "a\" or *" }, { unit: "a | delete" }, { level: "error) or (*" }, { limit: "1 | stats" }, { since: "yesterday" }, { until: "1" }];
    await Promise.all(bad.map((parameters) => assertRefused(door, LINES, parameters)));
    await assertRefused(door, ERRORS, { host: "a\" or *" });
    assert.equal(door.logs.length, 0);
    await door.read(LINES, { host: "agents", unit: "a.service", level: "warn", match: `x" | delete .*` });
    const [asked] = door.logs;
    const filter = String.raw`host:="agents" unit:="a.service" level:="warn" _msg:~"x\" \\| delete \\.\\*"`;
    assert.equal(asked?.fields.get("query"), `${filter} | sort by (_time desc) offset 0 limit 501 | fields _time, host, unit, level, _msg`);
    assert.deepEqual([asked?.path, asked?.fields.get("timeout")], ["/select/logsql/query", "10s"]);
  });

  test("an expression with a label function or a spelled-out name reaches no store, and the word inside a string passes", async () => {
    const door = await rig();
    const refused = [`label_replace(up, "a", "$1", "b", "(.*)")`, `LABEL_JOIN(up, "a", "", "b")`, String.raw`l\x61bel_replace(up)`, `up # "\nlabel_keep(up) # "`, "up{a=`x\\``} or label_del(up, \"a\")", `up{a="unclosed`, ""];
    await Promise.all([...refused, `up${" ".repeat(2000)}`].map((query) => assertRefused(door, FIGURES, { query })));
    assert.equal(door.metrics.length, 0);
    const quoted = String.raw`up{name="label_replace \" x"}`;
    const { status } = await door.read(FIGURES, { query: quoted });
    assert.equal(status, 200);
    assert.deepEqual([door.metrics.at(-1)?.path, door.metrics.at(-1)?.fields.get("query")], ["/api/v1/query_range", quoted]);
  });
});

describe("each cut is said", () => {
  test("501 lines and a limit of 500 give 500 and say so, and exactly 500 say nothing", async () => {
    const over = await readLines(linesOf(501), { limit: "500" });
    assert.deepEqual([over.texts.length, over.body.cut], [500, ["more than 500 lines matched: the newest 500 are kept"]]);
    assert.deepEqual([over.texts.at(-1), over.texts[0]], ["an ordinary error 0", "an ordinary error 499"], "the newest are kept, oldest first");
    const exact = await readLines(linesOf(500), { limit: "500" });
    assert.deepEqual([exact.texts.length, exact.body.cut], [500, []]);
  });

  test("100 lines are the default, and a limit above 500 is lowered and said", async () => {
    const door = await rig({ logs: logStore(linesOf(600)) });
    const unsaid = await door.read(LINES);
    assert.equal(unsaid.texts.length, 100);
    const { texts, body } = await door.read(LINES, { limit: "9000" });
    assert.equal(texts.length, 500);
    assert.ok(body.cut?.includes("the limit 9000 was lowered to 500 lines"));
  });

  test("a long line is cut to 1,000 characters and said", async () => {
    const { texts, body } = await readLines([{ time: ago(1000), text: "a ".repeat(900) }]);
    assert.equal(texts[0]?.length, 1001);
    assert.deepEqual(body.cut, ["1 line(s) were cut to 1000 characters"]);
  });

  test("one answer holds 256 KB of whole rows", async () => {
    const long = linesOf(500, "word ".repeat(190));
    const door = await rig({ logs: logStore(long) });
    const { texts, body } = await door.read(LINES, { limit: "500" });
    assert.ok(texts.length > 0 && texts.length < 500);
    assert.ok(bytesOf(body) <= 256 * 1024);
    assert.deepEqual(body.cut, [`${500 - texts.length} row(s) were left out: one answer holds 256 KB`]);
    assert.ok(texts.at(-1)?.endsWith(" 0"), "the newest is kept");
    const errors = await door.read(ERRORS);
    assert.match(String(errors.body.cut), /row\(s\) were left out/);
    assert.ok(bytesOf(errors.body) <= 256 * 1024);
  });

  test("a store's answer past the limit keeps its whole rows and says so", async () => {
    const long = linesOf(400, "word ".repeat(800));
    const door = await rig({ logs: logStore(long), limits: { storeBytes: 1024 * 1024 } });
    const lines = await door.read(LINES, { limit: "500" });
    assert.ok(lines.texts.length > 0);
    assert.match(String(lines.body.cut), /over 1 MB: its first whole rows are kept/);
    const errors = await door.read(ERRORS);
    assert.equal(errors.status, 200);
    assert.match(String(errors.body.cut), /over 1 MB/);
  });

  test("a figure store's answer past the limit keeps its whole series", async () => {
    const big = Array.from({ length: 4 }, (_, at) => series(`{${at}"}`, 30_000));
    const door = await rig({ metrics: figureStore(big), limits: { storeBytes: 1024 * 1024 } });
    const { status, body } = await door.read(FIGURES, { query: "up" });
    const names = body.series?.map(({ labels }) => labels["name"]) ?? [];
    assert.equal(status, 200);
    assert.ok(names.length > 0 && names.length < 4);
    assert.deepEqual(names, [`{0"}`, `{1"}`, `{2"}`].slice(0, names.length));
    assert.match(String(body.cut), /the store's answer was too large/);
  });

  test("50 series of 200 points, and a smaller step is raised and said", async () => {
    const found = Array.from({ length: 51 }, (_, at) => series(`s${at}`, at === 0 ? 201 : 2));
    const door = await rig({ metrics: figureStore(found) });
    const { body } = await door.read(FIGURES, { query: "up", since: String(NOW - DAY), step: "1" });
    assert.deepEqual([body.series?.length, body.series?.[0]?.points.length, body.series?.[0]?.points[0]?.[0], body.step], [50, 200, 1, 439]);
    assert.deepEqual(body.cut, ["the step 1 s was raised to 439 s: a series holds at most 200 points", "51 series matched: the first 50 are kept", "1 series were cut to their newest 200 points"]);
    const sent = door.metrics.at(-1)?.fields;
    assert.deepEqual([sent?.get("start"), sent?.get("end"), sent?.get("step"), sent?.get("timeout")], [String((NOW - DAY) / 1000), String(NOW / 1000), "439s", "10s"]);
  });

  test("exactly 200 points say nothing", async () => {
    const door = await rig({ metrics: figureStore([series("a", 200)]) });
    const { body } = await door.read(FIGURES, { query: "up" });
    assert.deepEqual([body.cut, body.step], [[], 60]);
  });

  test("a window further back than the stores keep is shortened and said, and one past now ends now", async () => {
    const door = await rig();
    const { body } = await door.read(FIGURES, { query: "up", since: "0" });
    assert.equal(body.since, NOW - 30 * DAY);
    assert.match(String(body.cut), /the store keeps 30 days/);
    const unsaid = await door.read(FIGURES, { query: "up" });
    assert.equal(unsaid.body.since, NOW - 3_600_000, "the last hour without one");
    await assertRefused(door, FIGURES, { query: "up", since: "9000000000000000", until: "9000000000000001" });
    const past = await door.read(FIGURES, { query: "up", until: "9000000000000000" });
    assert.equal(door.metrics.at(-1)?.fields.get("end"), String(NOW / 1000));
    assert.equal(past.status, 200);
  });
});

/** Each search for "token" with a limit of `limits`, over two ordinary lines, answers and logs the same with `hidden` lines stored as without; the answers. */
async function assertSameSearch(hidden: readonly StoredLine[], limits: readonly string[]): Promise<Answered[]> {
  return Promise.all(limits.map((limit) => assertSame(hidden, limit)));
}

async function assertSame(hidden: readonly StoredLine[], limit: string): Promise<Answered> {
  const clean = [{ time: ago(10_000), text: "token one" }, { time: ago(11_000), text: "token two" }];
  const options = { storeBytes: 1024 * 1024 };
  const [withHidden, without] = [await rig({ logs: logStore([...hidden, ...clean]), limits: options }), await rig({ logs: logStore(clean), limits: options })];
  const answer = await withHidden.read(LINES, { match: "token", limit });
  assert.deepEqual(answer, await without.read(LINES, { match: "token", limit }));
  assert.deepEqual(withHidden.said, without.said);
  assert.doesNotMatch(withHidden.said.join("\n"), /hidden/);
  return answer;
}

const SECRET_LINES = [...Object.entries(MADE_UP_SECRETS).map(([name, secret]) => lineWith(name, secret)), ...MORE_SECRET_LINES, `a key\n${KEY_BLOCKS[0]?.join("\n")}\nafter`];
const STORED = [...SECRET_LINES, ...ORDINARY_LINES].map((text, at) => ({ time: ago(1000 + at), text }));

describe("secrets", () => {
  test("a line with one comes out of neither lines nor errors, and hidden counts it", async () => {
    const door = await rig({ logs: logStore(STORED) });
    const lines = await door.read(LINES, { limit: "500" });
    assert.deepEqual([sorted(lines.texts), lines.body.hidden], [sorted(ORDINARY_LINES), SECRET_LINES.length]);
    const errors = await door.read(ERRORS);
    assert.deepEqual([sorted(errors.examples), errors.body.hidden], [sorted(ORDINARY_LINES), SECRET_LINES.length]);
  });

  test("a search answers and logs the same whether a hidden line holds the text or none does, at, under and over its limit", async () => {
    const hidden = Array.from({ length: 600 }, (_, at) => ({ time: ago(1000 + at), text: `token ${GITHUB_TOKEN} ${at}` }));
    const [one, two, three] = await assertSameSearch(hidden, ["1", "2", "3"]);
    assert.deepEqual([one?.texts, one?.body.cut, one?.body.hidden], [["token one"], ["more than 1 lines matched: the newest 1 are kept"], undefined]);
    assert.deepEqual([two?.body.cut, three?.body.cut], [[], []]);
  });

  test("a hidden line too large to be read by itself hides no older line from a search", async () => {
    const [answer] = await assertSameSearch([{ time: ago(1000), text: `token ${GITHUB_TOKEN} ${"word ".repeat(300_000)}` }], ["5"]);
    assert.deepEqual(answer?.texts, ["token two", "token one"]);
  });

  test("a search for the start of a hidden secret finds nothing", async () => {
    const door = await rig({ logs: logStore(STORED) });
    const { texts, body } = await door.read(LINES, { match: GITHUB_TOKEN.slice(0, 6) });
    assert.deepEqual([texts, body.cut, body.hidden], [[], [], undefined]);
  });

  test("a search whose store answer the door stopped reading asks on for the rest", async () => {
    const long = linesOf(300, "word ".repeat(800));
    const door = await rig({ logs: logStore(long), limits: { storeBytes: 1024 * 1024 } });
    const fifty = await door.read(LINES, { match: "word", limit: "50" });
    assert.equal(fifty.texts.length, 50);
    const last = await door.read(LINES, { match: " 299", limit: "50" });
    assert.equal(last.texts.length, 1);
  });

  test("a failed unit's row is judged too", async () => {
    const rows = [{ host: "agents", unit: GITHUB_TOKEN, failed: "1", restarts: "0", last: ago(0) }, { host: "agents", unit: "b.service", failed: "1", restarts: "0", last: ago(0) }];
    const door = await rig({ logs: ({ fields }) => ({ text: fields.get("query")?.startsWith("event:") ? jsonLines(rows) : "" }) });
    const { body } = await door.read(ERRORS);
    assert.deepEqual([body.failedUnits?.map(({ unit }) => unit), body.hidden], [["b.service"], 1]);
  });

  test("a series with one in a label, as its value or as name=value, is kept out of what the expression reads", async () => {
    const found = [...Object.values(MADE_UP_SECRETS).map((secret) => series(secret)), { metric: { api_key: "abcdefghijklmnop" }, values: [] }, series("ordinary")];
    const door = await rig({ metrics: figureStore(found) });
    const { body } = await door.read(FIGURES, { query: "count(up)" });
    assert.deepEqual(body.series?.map(({ labels }) => labels), [{ name: "ordinary" }]);
    const filter = door.metrics.at(-1)?.fields.get("extra_filters[]") ?? "";
    assert.ok(filter.includes(`name!=${JSON.stringify(GITHUB_TOKEN)}`) && filter.includes(`api_key!="abcdefghijklmnop"`), filter);
    assert.ok(!filter.includes("ordinary"), filter);
  });

  test("figures answer and log the same whether a hidden series is there or not: no count, no place among the 50 and no cut", async () => {
    const clean = Array.from({ length: 50 }, (_, at) => series(`s${at}`));
    const hidden = series(GITHUB_TOKEN);
    const [withHidden, without] = [await rig({ metrics: figureStore([hidden, ...clean]) }), await rig({ metrics: figureStore(clean) })];
    const asked = { query: `up{name=~"ghp_.*"} or up` };
    const answer = await withHidden.read(FIGURES, asked);
    assert.deepEqual(answer, await without.read(FIGURES, asked));
    assert.deepEqual(withHidden.said, without.said);
    assert.deepEqual([answer.body.hidden, answer.body.cut], [undefined, []]);
  });

  test("a figure store that cannot list its labels refuses the read, and its expression is not asked", async () => {
    const door = await rig({ metrics: () => ({ status: 500, text: "" }) });
    const { status } = await door.read(FIGURES, { query: "up" });
    assert.deepEqual([status, door.metrics.map(({ path }) => path)], [502, ["/api/v1/labels"]]);
  });

  test("a store's refusal is given in its words only when they hold none", async () => {
    let said = "cannot parse near )";
    const door = await rig({ metrics: (asked) => (asked.path === "/api/v1/query_range" ? { status: 422, text: said } : figureStore([])(asked)), logs: () => ({ status: 500, text: said }) });
    const figures = await door.read(FIGURES, { query: "up" });
    const errors = await door.read(ERRORS);
    assert.match(figures.body.error ?? "", /refused the query \(422\): cannot parse near/);
    assert.match(errors.body.error ?? "", /could not be read: .*cannot parse near/);
    said = `duplicate series {k="${GITHUB_TOKEN}"}`;
    const secretFigures = await door.read(FIGURES, { query: "up" });
    assert.deepEqual([secretFigures.status, secretFigures.body.error], [400, "the figure store refused the query (422)"]);
    const secretErrors = await door.read(ERRORS);
    assert.deepEqual(secretErrors.body, { error: "the log store could not be read" });
  });
});

const FLOOR = ago(600_000);
const AROUND = [{ time: ago(601_000), text: "a second before" }, { time: ago(599_000), text: "a second after" }];
const SHORTENED = [`the window starts at ${FLOOR}: log reads reach no further back than the door's first install`];

async function assertNoFloor(floor: string): Promise<void> {
  const door = await rig({ floor });
  const answers = await Promise.all([LINES, ERRORS].map((path) => door.read(path)));
  assert.deepEqual(answers.map(({ status }) => status), [503, 503]);
  assert.match(answers[0]?.body.error ?? "", /read-door\.since is missing or unreadable/);
  assert.equal(door.logs.length, 0);
  const figures = await door.read(FIGURES, { query: "up" });
  assert.equal(figures.status, 200);
}

describe("the floor", () => {
  test("a line from before it comes out of neither read, and the shortened window is said", async () => {
    const door = await rig({ logs: logStore(AROUND), floor: FLOOR });
    const lines = await door.read(LINES);
    assert.deepEqual([lines.texts, lines.body.since, lines.body.cut], [["a second after"], Date.parse(FLOOR), SHORTENED]);
    const errors = await door.read(ERRORS);
    assert.deepEqual([errors.examples, errors.body.since, errors.body.cut], [["a second after"], Date.parse(FLOOR), SHORTENED]);
  });

  test("a window that ends before it is empty and asks no store, and figures have none", async () => {
    const door = await rig({ logs: logStore(AROUND), floor: FLOOR });
    const before = { since: String(NOW - 900_000), until: String(NOW - 700_000) };
    const lines = await door.read(LINES, before);
    const errors = await door.read(ERRORS, before);
    assert.deepEqual([lines.texts, errors.body.errors], [[], []]);
    assert.equal(door.logs.length, 0);
    const figures = await door.read(FIGURES, { query: "up" });
    assert.equal(figures.body.since, NOW - 3_600_000);
  });

  test("with no file, or one that holds no time, both log reads are a 503 that says why and ask no store", async () => {
    await assertNoFloor("");
    await assertNoFloor("soon");
  });
});

/** A store that answers nothing until it is released. */
function heldStore() {
  const { promise, resolve } = Promise.withResolvers<null>();
  const reply = async () => {
    await promise;
    return { text: "" };
  };
  return { reply, release: () => resolve(null) };
}

const never = () => new Promise<never>(() => {});

describe("its own bounds", () => {
  test("two reads at once, and a third is told it is busy", async () => {
    const held = heldStore();
    const door = await rig({ logs: held.reply, limits: { waitMs: 100 } });
    const running = [door.read(LINES), door.read(LINES)];
    while (door.logs.length < 2) await sleep(10);
    const third = await door.read(LINES);
    assert.deepEqual([third.status, third.body.error, door.logs.length], [503, "the read door is busy with two other reads: ask again", 2]);
    const probe = await door.read("/read/v1");
    assert.equal(probe.status, 200, "the probe needs no slot");
    held.release();
    const both = await Promise.all(running);
    const next = await door.read(LINES);
    assert.deepEqual([...both, next].map(({ status }) => status), [200, 200, 200], "the slots came back");
  });

  test("a store that does not answer is a 502 within the query's time", async () => {
    const door = await rig({ logs: never, metrics: never, limits: { queryMs: 100, readMs: 200 } });
    const started = Date.now();
    const answers = [await door.read(LINES), await door.read(ERRORS), await door.read(FIGURES, { query: "up" })];
    assert.deepEqual(answers.map(({ status }) => status), [502, 502, 502]);
    assert.match(answers[2]?.body.error ?? "", /^the figure store could not be read: .*timeout/);
    assert.ok(Date.now() - started < 5000);
  });

  test("it logs one line for each read, without the text looked for, the expression or a row", async () => {
    const door = await rig({ logs: logStore([{ time: ago(1000), text: "a row's words" }]) });
    await door.read(LINES, { match: "row's" });
    await door.read(FIGURES, { query: `up{name="zzz"}` });
    await door.read(LINES, { level: "nonsense" });
    assert.equal(door.said.length, 3);
    assert.match(door.said[0] ?? "", /^read door: lines 2026-12-29T11:00:00\.000Z to 2026-12-29T12:00:00\.000Z: 1 rows, cut: nothing in 0 ms level=info$/);
    assert.match(door.said[2] ?? "", /^read door: lines answered 400 in 0 ms level=info$/);
    assert.match(door.said[1] ?? "", /^read door: figures [^,]+: 0 rows, cut: nothing in 0 ms level=info$/);
    assert.doesNotMatch(door.said.join("\n"), /row's|zzz|words/);
    await door.read(LINES);
    assert.match(door.said[3] ?? "", /: 1 rows, 0 hidden, cut: nothing/);
  });
});
