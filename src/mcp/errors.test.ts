// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- the board is a stand-in and the store is a local server: nothing here reads GitHub
/** HEY-289: `atomaut errors` and the MCP's `errors` list failed units and repeated errors through the board's route, which reads the store */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { CODE_KIND, readErrors } from "../ticket-mode/failure-alerts/errors.ts";
import { errorsRoute } from "../ticket-mode/errors-route.ts";
import { BoardRefusal, type BoardClient } from "./board-client.ts";
import { errorsAnswer, failureText } from "./errors-command.ts";
import { errorTools } from "./errors-tool.ts";

const NOW = Date.parse("2026-12-23T03:00:00Z");
const servers: { close: () => void }[] = [];
after(() => servers.forEach((server) => server.close()));

const NO_MEMORY = "cannot execute query [event:in(failed, restart)]: not enough memory: the running queries may use up to 48MB together";

/** A stand-in VictoriaLogs that keeps the queries it was asked. It answers its first `refusals` queries with a 400 that says `refusal`. */
async function store({ refusals = 0, refusal = NO_MEMORY } = {}) {
  const queries: URLSearchParams[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const asked = new URLSearchParams(body);
    queries.push(asked);
    if (queries.length <= refusals) return void response.writeHead(400).end(refusal);
    const row = asked.get("query")?.startsWith("event:")
      ? { host: "agents", unit: "atomaut-terminal.service", failed: "40", restarts: "39", last: "2026-12-23T02:59:00Z" }
      : { host: "agents", unit: "atomaut-instance.service", kind: "error=run-crashed", total: "7", example: "ticket:serve: HEY-1 crashed error=run-crashed" };
    response.end(`${JSON.stringify(row)}\n`);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  return { queries, url: `http://127.0.0.1:${(server.address() as { port: number }).port}` };
}

/** The board as the command reaches it: its route, over `monitoringLogs`. */
const boardOver = (monitoringLogs: string | null): BoardClient => ({
  read: async (path) => {
    const url = new URL(path, "http://board");
    const [status, body] = (await errorsRoute({ now: () => NOW, monitoringLogs }, { method: "GET", path: url.pathname, query: url.searchParams })) ?? [0, {}];
    if (status !== 200) throw new BoardRefusal(status, (body as { error: string }).error);
    return body;
  },
  send: async () => assert.fail("a read only"),
});

test("the command lists failed units and repeated errors with counts, filtered to a host and a unit", async () => {
  const logs = await store();
  const text = await errorsAnswer(["--since=2h", "--host=agents", "--unit=atomaut-instance.service"], boardOver(logs.url), NOW);
  assert.match(text, /agents atomaut-terminal\.service: failed 40, restarted 39/);
  assert.match(text, /7× agents atomaut-instance\.service: ticket:serve: HEY-1 crashed/);
  assert.equal(logs.queries[0]?.get("start"), "2026-12-23T01:00:00.000Z");
  assert.ok(logs.queries.every((query) => query.get("query")?.includes("host:=\"agents\" unit:=\"atomaut-instance.service\"")));
});

test("--json answers the record, and the tool answers the same list", async () => {
  const logs = await store();
  const read = JSON.parse(await errorsAnswer(["--json"], boardOver(logs.url), NOW)) as { errors: { total: number }[] };
  assert.equal(read.errors[0]?.total, 7);
  const [tool] = errorTools({ board: boardOver(logs.url), now: () => NOW });
  assert.match((await tool!.call({})).text, /atomaut-terminal\.service: failed 40/);
});

test("a board with no store says which board to ask, and a name that could add to the query is refused", async () => {
  await assert.rejects(errorsAnswer([], boardOver(null), NOW), /store host's board/);
  const logs = await store();
  await assert.rejects(errorsAnswer(["--unit=x\" or *"], boardOver(logs.url), NOW), /unit must be a unit's name/);
  assert.equal(logs.queries.length, 0);
});

test("30 days back, the limit, is answered although the board reads its clock a moment after the caller", async () => {
  const logs = await store();
  assert.match(await errorsAnswer(["--since=30d"], boardOver(logs.url), NOW - 2_000), /atomaut-terminal/);
});

test("a query the store has no memory for is asked again, and the list is printed", async () => {
  const logs = await store({ refusals: 2 });
  const text = await errorsAnswer([], boardOver(logs.url), NOW);
  assert.match(text, /atomaut-terminal\.service: failed 40/);
  assert.match(text, /7× agents atomaut-instance\.service/);
  const [first, second, third, fourth] = logs.queries.map((query) => query.get("query"));
  assert.deepEqual([second, third], [first, first]);
  assert.notEqual(fourth, first, "the second query waits for the first");
  assert.equal(logs.queries.length, 4);
});

test("a lasting refusal is one short line without the query, after four tries", async () => {
  const logs = await store({ refusals: Number.POSITIVE_INFINITY });
  const refused = await errorsAnswer([], boardOver(logs.url), NOW).then(() => assert.fail("answered"), (error: unknown) => error);
  assert.equal(failureText(refused), "atomaut errors: the monitoring store could not be read: it is short of memory and refused the query 4 times. Run this again in a minute, or ask for a shorter time (since).\n");
  assert.equal(logs.queries.length, 4);
});

test("a read whose time runs out between tries still says the store is short of memory", async () => {
  const logs = await store({ refusals: Number.POSITIVE_INFINITY });
  await assert.rejects(readErrors(logs.url, { sinceMs: NOW }, 100), /short of memory and refused the query once\. Run this again/);
});

test("another 400 is not asked again, and an argument's refusal still says the usage", async () => {
  const logs = await store({ refusals: Number.POSITIVE_INFINITY, refusal: "cannot parse query" });
  await assert.rejects(errorsAnswer([], boardOver(logs.url), NOW), /answered 400: cannot parse query/);
  assert.equal(logs.queries.length, 1);
  assert.match(failureText(new BoardRefusal(400, "unit must be a unit's name")), /usage: atomaut errors/);
});

test("the three alert rules over error lines and the dashboard count a coded line as this list does", () => {
  const read = (path: string) => readFileSync(new URL(`../../host/monitoring/grafana/${path}`, import.meta.url), "utf8");
  assert.equal(read("provisioning/alerting/rules.yaml").split(CODE_KIND).length - 1, 3);
  assert.ok(read("dashboards/hosts-and-failures.json").includes(JSON.stringify(CODE_KIND).slice(1, -1)));
});
