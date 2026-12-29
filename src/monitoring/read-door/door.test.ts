/** HEY-592: the read door has no route to a store's writing or deleting endpoints, says each cut, hides each secret and reads no line from before its floor. */
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { describe, test } from "node:test";

import { KEY_BLOCKS, lineWith, MADE_UP_SECRETS, MORE_SECRET_LINES, ORDINARY_LINES } from "../secrets.test.support.ts";
import { ago, jsonLines, logStore, matrix, NOW, rig, statusOf } from "./door.test.support.ts";
import type { StoredLine } from "./door.test.types.ts";

const ERRORS = "/read/v1/errors";
const LINES = "/read/v1/lines";
const FIGURES = "/read/v1/figures";
const linesOf = (count: number, text = "an ordinary error"): StoredLine[] => Array.from({ length: count }, (_, at) => ({ time: ago(60_000 + at), text: `${text} ${at}` }));
const textsOf = (body: Record<string, unknown>): string[] => (body["lines"] as { text: string }[]).map(({ text }) => text);
const series = (label: string, points = 2) => ({ metric: { name: label }, values: Array.from({ length: points }, (_, at) => [at, "1"]) });
const DAY = 86_400_000;

describe("what the door refuses", () => {
  const FORBIDDEN = ["/delete/run_task", "/delete/stop_task", "/insert/jsonline", "/internal/force_flush", "/internal/force_merge", "/api/v1/admin/tsdb/delete_series", "/api/v1/import", "/snapshot/create",
    "/select/logsql/query", "/api/v1/query"];
  const VARIANTS = ["/read/v1/../../delete/run_task", "/read/v1/%2e%2e/delete/run_task", "//read/v1/errors", "/read//v1/lines", "/read/v1/errors/", "/read/v1/errors/..", "http://127.0.0.1/read/v1/errors", "/api/v1/write/../admin"];

  test("a writing or deleting endpoint of a store, by any method, and no store sees a request", async () => {
    const door = await rig();
    for (const path of [...FORBIDDEN, ...VARIANTS]) {
      for (const method of ["GET", "POST", "PUT", "DELETE"]) assert.equal(await statusOf(door.url, method, path), 404, `${method} ${path}`);
    }
    for (const path of ["/read/v1", ERRORS, LINES, FIGURES]) {
      for (const method of ["POST", "DELETE", "PUT", "HEAD"]) assert.equal(await statusOf(door.url, method, path), 405, `${method} ${path}`);
    }
    assert.equal(await statusOf(door.url, "GET", "/api/v1/write"), 405);
    assert.deepEqual([door.logs, door.metrics, door.collector], [[], [], []]);
  });

  test("the probe answers without asking a store", async () => {
    const door = await rig();
    assert.deepEqual(await door.read("/read/v1"), { status: 200, body: { door: 1 } });
    assert.deepEqual([door.logs, door.metrics], [[], []]);
  });

  test("a shipper's figures arrive at the collector byte for byte, on its path alone, and at no store", async () => {
    const door = await rig();
    const body = Buffer.from([0, 255, 13, 10, 128, 7]);
    const response = await fetch(`${door.url}/api/v1/write?extra=1`, { method: "POST", body, headers: { "content-encoding": "snappy", "content-type": "application/x-protobuf", authorization: "not passed on" } });
    assert.equal(response.status, 204);
    const [got] = door.collector;
    assert.deepEqual([got?.method, got?.path, got?.body, got?.headers["content-encoding"], got?.headers["content-type"], got?.headers.authorization], ["POST", "/api/v1/write", body, "snappy", "application/x-protobuf", undefined]);
    assert.deepEqual([door.logs, door.metrics], [[], []]);
  });

  test("a field that tries to add to the query is refused or stays literal", async () => {
    const door = await rig();
    for (const [name, value] of [["host", "a\" or *"], ["unit", "a | delete"], ["level", "error) or (*"], ["limit", "1 | stats"], ["since", "yesterday"], ["until", "1"]] as const) {
      assert.equal((await door.read(LINES, { [name]: value })).status, 400, name);
    }
    assert.equal((await door.read(ERRORS, { host: "a\" or *" })).status, 400);
    assert.equal(door.logs.length, 0);
    await door.read(LINES, { host: "agents", unit: "a.service", level: "warn", match: `x" | delete .*` });
    const query = door.logs[0]?.fields.get("query") ?? "";
    assert.equal(query, `${String.raw`host:="agents" unit:="a.service" level:="warn" _msg:~"x\" \\| delete \\.\\*"`} | sort by (_time desc) offset 0 limit 501 | fields _time, host, unit, level, _msg`);
    assert.deepEqual([door.logs[0]?.path, door.logs[0]?.fields.get("timeout")], ["/select/logsql/query", "10s"]);
  });

  test("an expression with a label function or a spelled-out name reaches no store, and the word inside a string passes", async () => {
    const door = await rig();
    const refused = ["label_replace(up, \"a\", \"$1\", \"b\", \"(.*)\")", "LABEL_JOIN(up, \"a\", \"\", \"b\")", String.raw`l\x61bel_replace(up)`, "up # \"\nlabel_keep(up) # \"", "up{a=`x\\``} or label_del(up, \"a\")", "up{a=\"unclosed", ""];
    for (const query of refused) assert.equal((await door.read(FIGURES, { query })).status, 400, query);
    assert.equal((await door.read(FIGURES, { query: `up${" ".repeat(2000)}` })).status, 400);
    assert.equal(door.metrics.length, 0);
    assert.equal((await door.read(FIGURES, { query: `up{name="label_replace \\" x"}` })).status, 200);
    assert.deepEqual([door.metrics[0]?.path, door.metrics[0]?.fields.get("query")], ["/api/v1/query_range", `up{name="label_replace \\" x"}`]);
  });
});

describe("each cut is said", () => {
  test("501 lines and a limit of 500 give 500 and say so, and exactly 500 say nothing", async () => {
    const over = await (await rig({ logs: logStore(linesOf(501)) })).read(LINES, { limit: "500" });
    assert.equal(textsOf(over.body).length, 500);
    assert.deepEqual(over.body["cut"], ["more than 500 lines matched: the newest 500 are kept"]);
    assert.deepEqual([textsOf(over.body).at(-1), textsOf(over.body)[0]], ["an ordinary error 0", "an ordinary error 499"], "the newest are kept, oldest first");
    const exact = await (await rig({ logs: logStore(linesOf(500)) })).read(LINES, { limit: "500" });
    assert.deepEqual([textsOf(exact.body).length, exact.body["cut"]], [500, []]);
  });

  test("100 lines are the default, and a limit above 500 is lowered and said", async () => {
    const door = await rig({ logs: logStore(linesOf(600)) });
    assert.equal(textsOf((await door.read(LINES)).body).length, 100);
    const { body } = await door.read(LINES, { limit: "9000" });
    assert.equal(textsOf(body).length, 500);
    assert.ok((body["cut"] as string[]).includes("the limit 9000 was lowered to 500 lines"));
  });

  test("a long line is cut to 1,000 characters and said", async () => {
    const { body } = await (await rig({ logs: logStore([{ time: ago(1000), text: "a ".repeat(900) }]) })).read(LINES);
    assert.equal(textsOf(body)[0]?.length, 1001);
    assert.deepEqual(body["cut"], ["1 line(s) were cut to 1000 characters"]);
  });

  test("one answer holds 256 KB of whole rows", async () => {
    const { body } = await (await rig({ logs: logStore(linesOf(500, "word ".repeat(190))) })).read(LINES, { limit: "500" });
    const kept = textsOf(body).length;
    assert.ok(kept > 0 && kept < 500);
    assert.ok(Buffer.byteLength(JSON.stringify(body)) <= 256 * 1024);
    assert.deepEqual(body["cut"], [`${500 - kept} row(s) were left out: one answer holds 256 KB`]);
    assert.equal(textsOf(body).at(-1)?.endsWith(" 0"), true, "the newest is kept");
    const errors = await (await rig({ logs: logStore(linesOf(500, "word ".repeat(190))) })).read(ERRORS);
    assert.match(String(errors.body["cut"]), /row\(s\) were left out/);
    assert.ok(Buffer.byteLength(JSON.stringify(errors.body)) <= 256 * 1024);
  });

  test("a store's answer past the limit keeps its whole rows and says so", async () => {
    const limits = { storeBytes: 1024 * 1024 };
    const logs = await rig({ logs: logStore(linesOf(400, "word ".repeat(800))), limits });
    const lines = await logs.read(LINES, { limit: "500" });
    assert.ok(textsOf(lines.body).length > 0);
    assert.match(String(lines.body["cut"]), /over 1 MB: its first whole rows are kept/);
    const errors = await logs.read(ERRORS);
    assert.equal(errors.status, 200);
    assert.match(String(errors.body["cut"]), /over 1 MB/);
    const big = Array.from({ length: 4 }, (_, at) => series(`{${at}"}`.repeat(1), 30_000));
    const figures = await (await rig({ metrics: () => ({ text: matrix(big) }), limits })).read(FIGURES, { query: "up" });
    assert.equal(figures.status, 200);
    assert.deepEqual((figures.body["series"] as { labels: unknown }[]).map(({ labels }) => labels), [{ name: `{0"}` }, { name: `{1"}` }, { name: `{2"}` }].slice(0, (figures.body["series"] as unknown[]).length));
    assert.match(String(figures.body["cut"]), /the store's answer was too large/);
  });

  test("50 series of 200 points, and a smaller step is raised and said", async () => {
    const found = Array.from({ length: 51 }, (_, at) => series(`s${at}`, at === 0 ? 201 : 2));
    const door = await rig({ metrics: () => ({ text: matrix(found) }) });
    const { body } = await door.read(FIGURES, { query: "up", since: String(NOW - DAY), step: "1" });
    const shown = body["series"] as { points: [number, string][] }[];
    assert.deepEqual([shown.length, shown[0]?.points.length, shown[0]?.points[0]?.[0], body["step"]], [50, 200, 1, 439]);
    assert.deepEqual(body["cut"], ["the step 1 s was raised to 439 s: a series holds at most 200 points", "51 series matched: the first 50 are kept", "1 series were cut to their newest 200 points"]);
    const sent = door.metrics[0]?.fields;
    assert.deepEqual([sent?.get("start"), sent?.get("end"), sent?.get("step"), sent?.get("timeout")], [String((NOW - DAY) / 1000), String(NOW / 1000), "439s", "10s"]);
    const exact = await (await rig({ metrics: () => ({ text: matrix([series("a", 200)]) }) })).read(FIGURES, { query: "up" });
    assert.deepEqual([exact.body["cut"], exact.body["step"]], [[], 60]);
  });

  test("a window further back than the stores keep is shortened and said", async () => {
    const door = await rig();
    const { body } = await door.read(FIGURES, { query: "up", since: "0" });
    assert.equal(body["since"], NOW - 30 * DAY);
    assert.match(String(body["cut"]), /the store keeps 30 days/);
    assert.equal((await door.read(FIGURES, { query: "up" })).body["since"], NOW - 3_600_000, "the last hour without one");
    assert.equal((await door.read(FIGURES, { query: "up", since: "9000000000000000", until: "9000000000000001" })).status, 400);
    assert.equal((await door.read(FIGURES, { query: "up", until: "9000000000000000" })).body["until"], NOW, "nothing is stored past now");
    assert.equal((await door.read("/read/v1")).status, 200);
  });
});

describe("secrets", () => {
  const secretLines = [...Object.entries(MADE_UP_SECRETS).map(([name, secret]) => lineWith(name, secret)), ...MORE_SECRET_LINES, `a key\n${KEY_BLOCKS[0]?.join("\n")}\nafter`];
  const stored = [...secretLines, ...ORDINARY_LINES].map((text, at) => ({ time: ago(1000 + at), text }));
  const ordinary = ORDINARY_LINES.toSorted((a, b) => a.localeCompare(b));

  test("a line with one comes out of neither lines nor errors, and hidden counts it", async () => {
    const door = await rig({ logs: logStore(stored) });
    const lines = await door.read(LINES, { limit: "500" });
    assert.deepEqual(textsOf(lines.body).toSorted((a, b) => a.localeCompare(b)), ordinary);
    assert.equal(lines.body["hidden"], secretLines.length);
    const errors = await door.read(ERRORS);
    assert.deepEqual((errors.body["errors"] as { example: string }[]).map(({ example }) => example).toSorted((a, b) => a.localeCompare(b)), ordinary);
    assert.equal(errors.body["hidden"], secretLines.length);
  });

  test("a search says nothing of a hidden line: the same answer whether lines with a secret hold the text or none does", async () => {
    const secret = MADE_UP_SECRETS["github-token"] ?? "";
    // More hidden matches than one page holds, all newer than the clean ones.
    const hidden = Array.from({ length: 600 }, (_, at) => ({ time: ago(1000 + at), text: `token ${secret} ${at}` }));
    const clean = [{ time: ago(10_000), text: "token one" }, { time: ago(11_000), text: "token two" }];
    const withHidden = await rig({ logs: logStore([...hidden, ...clean]) });
    for (const limit of ["1", "2"]) {
      const without = await (await rig({ logs: logStore(clean) })).read(LINES, { match: "token", limit });
      assert.deepEqual(await withHidden.read(LINES, { match: "token", limit }), without);
      assert.equal(without.body["hidden"], undefined);
    }
    const one = await withHidden.read(LINES, { match: "token", limit: "1" });
    assert.deepEqual([textsOf(one.body), one.body["cut"]], [["token one"], ["more than 1 lines matched: the newest 1 are kept"]]);
    assert.deepEqual(textsOf((await withHidden.read(LINES, { match: secret.slice(0, 6) })).body), []);
  });

  test("a search whose store answer the door stopped reading asks on for the rest", async () => {
    const door = await rig({ logs: logStore(linesOf(300, "word ".repeat(800))), limits: { storeBytes: 1024 * 1024 } });
    const { body } = await door.read(LINES, { match: "word", limit: "50" });
    assert.equal(textsOf(body).length, 50);
    const all = await door.read(LINES, { match: " 299", limit: "50" });
    assert.equal(textsOf(all.body).length, 1);
  });

  test("a failed unit's row is judged too", async () => {
    const secret = MADE_UP_SECRETS["github-token"] ?? "";
    const rows = [{ host: "agents", unit: secret, failed: "1", restarts: "0", last: ago(0) }, { host: "agents", unit: "b.service", failed: "1", restarts: "0", last: ago(0) }];
    const door = await rig({ logs: ({ fields }) => ({ text: fields.get("query")?.startsWith("event:") ? jsonLines(rows) : "" }) });
    const { body } = await door.read(ERRORS);
    assert.deepEqual([(body["failedUnits"] as { unit: string }[]).map(({ unit }) => unit), body["hidden"]], [["b.service"], 1]);
  });

  test("a series with one in a label, as its value or as name=value, is left out and counted", async () => {
    const found = [...Object.values(MADE_UP_SECRETS).map((secret) => series(secret)), { metric: { api_key: "abcdefghijklmnop" }, values: [] }, series("ordinary")];
    const { body } = await (await rig({ metrics: () => ({ text: matrix(found) }) })).read(FIGURES, { query: "up" });
    assert.deepEqual((body["series"] as { labels: unknown }[]).map(({ labels }) => labels), [{ name: "ordinary" }]);
    assert.equal(body["hidden"], found.length - 1);
  });

  test("a store's refusal is given in its words only when they hold none", async () => {
    let said = "cannot parse near )";
    const door = await rig({ metrics: () => ({ status: 422, text: said }), logs: () => ({ status: 500, text: said }) });
    assert.match(String((await door.read(FIGURES, { query: "up" })).body["error"]), /refused the query \(422\): cannot parse near/);
    assert.match(String((await door.read(ERRORS)).body["error"]), /could not be read: .*cannot parse near/);
    said = `duplicate series {k="${MADE_UP_SECRETS["github-token"]}"}`;
    const figures = await door.read(FIGURES, { query: "up" });
    assert.deepEqual([figures.status, figures.body["error"]], [400, "the figure store refused the query (422)"]);
    assert.deepEqual((await door.read(ERRORS)).body, { error: "the log store could not be read" });
  });
});

describe("the floor", () => {
  const floor = ago(600_000);
  const around = [{ time: ago(601_000), text: "a second before" }, { time: ago(599_000), text: "a second after" }];

  test("a line from before it comes out of neither read, and the shortened window is said", async () => {
    const door = await rig({ logs: logStore(around), floor });
    const lines = await door.read(LINES);
    assert.deepEqual(textsOf(lines.body), ["a second after"]);
    const errors = await door.read(ERRORS);
    assert.deepEqual((errors.body["errors"] as { example: string }[]).map(({ example }) => example), ["a second after"]);
    for (const { body } of [lines, errors]) {
      assert.equal(body["since"], Date.parse(floor));
      assert.deepEqual(body["cut"], [`the window starts at ${floor}: log reads reach no further back than the door's first install`]);
    }
  });

  test("a window that ends before it is empty and asks no store, and figures have none", async () => {
    const door = await rig({ logs: logStore(around), floor });
    const before = { since: String(NOW - 900_000), until: String(NOW - 700_000) };
    assert.deepEqual([textsOf((await door.read(LINES, before)).body), (await door.read(ERRORS, before)).body["errors"]], [[], []]);
    assert.equal(door.logs.length, 0);
    assert.equal((await door.read(FIGURES, { query: "up" })).body["since"], NOW - 3_600_000);
  });

  test("with no file, or one that holds no time, both log reads are a 503 that says why and ask no store", async () => {
    for (const floorText of [null, "soon"]) {
      const door = await rig({ floor: floorText });
      for (const path of [LINES, ERRORS]) {
        const { status, body } = await door.read(path);
        assert.equal(status, 503);
        assert.match(String(body["error"]), /read-door\.since is missing or unreadable/);
      }
      assert.equal(door.logs.length, 0);
      assert.equal((await door.read(FIGURES, { query: "up" })).status, 200);
    }
  });
});

describe("its own bounds", () => {
  test("two reads at once, and a third is told it is busy", async () => {
    let release = (): void => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    const door = await rig({ logs: async () => { await held; return { text: "" }; }, limits: { waitMs: 100 } });
    const running = [door.read(LINES), door.read(LINES)];
    while (door.logs.length < 2) await sleep(10);
    const third = await door.read(LINES);
    assert.deepEqual([third.status, third.body["error"], door.logs.length], [503, "the read door is busy with two other reads: ask again", 2]);
    assert.equal((await door.read("/read/v1")).status, 200, "the probe needs no slot");
    release();
    assert.deepEqual((await Promise.all(running)).map(({ status }) => status), [200, 200]);
    assert.equal((await door.read(LINES)).status, 200, "the slots came back");
  });

  test("a store that does not answer is a 502 within the query's time", async () => {
    const never = () => new Promise<never>(() => {});
    const door = await rig({ logs: never, metrics: never, limits: { queryMs: 100, readMs: 200 } });
    const started = Date.now();
    for (const [path, parameters] of [[LINES, {}], [ERRORS, {}], [FIGURES, { query: "up" }]] as const) assert.equal((await door.read(path, parameters)).status, 502, path);
    assert.ok(Date.now() - started < 5000);
  });

  test("it logs one line for each read, without the text looked for, the expression or a row", async () => {
    const door = await rig({ logs: logStore([{ time: ago(1000), text: "a row's words" }]) });
    await door.read(LINES, { match: "row's" });
    await door.read(FIGURES, { query: "up{name=\"zzz\"}" });
    await door.read(LINES, { level: "nonsense" });
    assert.equal(door.said.length, 3);
    assert.match(door.said[0] ?? "", /^read door: lines 2026-12-29T11:00:00\.000Z to 2026-12-29T12:00:00\.000Z: 1 rows, 0 hidden, cut: nothing in 0 ms level=info$/);
    assert.match(door.said[2] ?? "", /^read door: lines answered 400 in 0 ms level=info$/);
    assert.doesNotMatch(door.said.join("\n"), /row's|zzz|words/);
  });
});
