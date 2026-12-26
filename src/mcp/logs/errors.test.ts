// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- the board is a stand-in and the store is a local server: nothing here reads GitHub
/** HEY-289: `atomaut errors` and the MCP's `errors` list failed units and repeated errors through the board's route, which reads the store */
import { after, test } from "node:test";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { CODE_KIND, errorsText, readErrors } from "../../ticket-mode/failure-alerts/errors.ts";
import { errorsRoute } from "../../ticket-mode/board-routes/errors-route.ts";
import { journalReader } from "../../monitoring/own-journal/reader.ts";
import { BoardRefusal } from "../board/board-client.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import type { ClosableServer, ErrorSentence, ErrorsJson, JournalOptions, ListeningAddress } from "./errors.types.ts";
import { errorsAnswer, failureText } from "./errors-command.ts";
import { errorTools } from "./errors-tool.ts";
import type { OwnJournal } from "../../monitoring/own-journal/reader.types.ts";
import assert from "node:assert/strict";

const NOW = Date.parse("2026-12-23T03:00:00Z");
const servers: ClosableServer[] = [];
after(() => { for (const server of servers) server.close(); });

const read = (path: string) => readFileSync(new URL(`../../../host/monitoring/grafana/${path}`, import.meta.url), "utf8");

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
  return { queries, url: `http://127.0.0.1:${(server.address() as ListeningAddress).port}` };
}

/** The board as the command reaches it: its route, over `monitoringLogs`, or over `journal` where that is null. */
const boardOver = (monitoringLogs: string | undefined, journal?: OwnJournal): BoardClient => ({
  read: async (path) => {
    const url = new URL(path, "http://board");
    const [status, body] = (await errorsRoute({ now: () => NOW, monitoringLogs, journal }, { method: "GET", path: url.pathname, query: url.searchParams })) ?? [0, {}];
    if (status !== 200) throw new BoardRefusal(status, (body as ErrorSentence).error);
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
  const listed = JSON.parse(await errorsAnswer(["--json"], boardOver(logs.url), NOW)) as ErrorsJson;
  assert.equal(listed.errors[0]?.total, 7);
  const [tool] = errorTools({ board: boardOver(logs.url), now: () => NOW });
  const answer = await tool!.call({});
  assert.match(answer.text, /atomaut-terminal\.service: failed 40/);
});

/** A stand-in for the journal of the host `agents`, which keeps what it was asked, and whose read throws `fails` when given. */
function journal({ fails }: JournalOptions = {}) {
  const asked: unknown[] = [];
  const own: OwnJournal = {
    host: "agents",
    read: async (ask) => {
      asked.push(ask);
      if (fails !== undefined) throw fails;
      return { since: ask.sinceMs, ownHost: "agents",
        failedUnits: [{ host: "agents", unit: "atomaut-terminal.service", failed: 4, restarts: 3, last: "2026-12-23T02:59:00.000Z" }],
        errors: [{ host: "agents", unit: "atomaut-instance.service", kind: "error=run-crashed", total: 7, example: "HEY-1 crashed error=run-crashed" }] };
    },
  };
  return { asked, own };
}

/** What stderr says when the command with `argv` is refused by `board`. */
async function refusedWith(argv: readonly string[], board: BoardClient): Promise<string> {
  return failureText(await failureOf(errorsAnswer(argv, board, NOW)));
}

/** The error `call` fails with; the test fails when `call` answers. */
async function failureOf(call: Promise<unknown>): Promise<unknown> {
  const [outcome] = await Promise.allSettled([call]);
  return outcome?.status === "rejected" ? outcome.reason : assert.fail("answered");
}

test("a board with no store lists its own host's journal, and says so in the first line", async () => {
  const { asked, own } = journal();
  const text = await errorsAnswer(["--host=agents", "--since=24h"], boardOver(undefined, own), NOW - 2_000);
  assert.match(text, /^Since 2026-12-22T02:59Z, from agents's own journal only\.\n/);
  assert.match(text, /agents atomaut-terminal\.service: failed 4, restarted 3/);
  assert.match(text, /7× agents atomaut-instance\.service: HEY-1 crashed/);
  const [tool] = errorTools({ board: boardOver(undefined, own), now: () => NOW });
  const answer = await tool!.call({});
  assert.match(answer.text, /from agents's own journal only[\s\S]*atomaut-terminal\.service: failed 4/);
  assert.equal(asked.length, 2);
});

test("an empty list of one host's journal names the host, and one that was not all read says so", () => {
  const empty = { since: NOW, failedUnits: [], errors: [], ownHost: "agents" };
  assert.equal(errorsText(empty), "Since 2026-12-23T03:00Z, from agents's own journal only: no failed unit and no error line.");
  assert.match(errorsText({ ...empty, partial: true }), /only \(the board's user cannot read all of it: other users' and system units are missing\): no failed/);
  assert.equal(errorsText({ since: NOW, failedUnits: [], errors: [] }), "Since 2026-12-23T03:00Z: no failed unit and no error line.");
});

test("another host and a window over 24 hours are each refused in a line, and the journal is not read", async () => {
  const { asked, own } = journal();
  assert.equal(await refusedWith(["--host=ai-server"], boardOver(undefined, own)),
    "atomaut errors: this board reads only agents's own journal: ask for ai-server on the store host's board (docs/guide/monitoring.md)\n");
  await assert.rejects(errorsAnswer(["--since=25h"], boardOver(undefined, own), NOW), /at most 24 hours back.*store host's board/);
  await assert.rejects(errorsAnswer(["--unit=x\" or *"], boardOver(undefined, own), NOW), /unit must be a unit's name/);
  assert.equal(asked.length, 0);
});

test("a host with no journal is told where to look, in one line", async () => {
  const mac = journalReader({ host: "mac", platform: "darwin", env: { HOME: "/Users/someone" } });
  const said = await refusedWith([], boardOver(undefined, mac));
  assert.match(said, /^atomaut errors: this host has no systemd journal: ask on the store host's board .*unit log files in .*logs\n$/);
});

test("a journal that cannot be read is an error, never an empty list", async () => {
  const { own } = journal({ fails: new Error("journalctl ended with 1: Failed to open journal") });
  assert.equal(await refusedWith([], boardOver(undefined, own)), "atomaut errors: this host's journal could not be read: journalctl ended with 1: Failed to open journal\n");
});

test("a name that could add to the store's query is refused", async () => {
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
  const logs = await store({ refusals: Infinity });
  const refused = await failureOf(errorsAnswer([], boardOver(logs.url), NOW));
  assert.equal(failureText(refused), "atomaut errors: the monitoring store could not be read: it is short of memory and refused the query 4 times. Run this again in a minute, or ask for a shorter time (since).\n");
  assert.equal(logs.queries.length, 4);
});

test("a read whose time runs out between tries still says the store is short of memory", async () => {
  const logs = await store({ refusals: Infinity });
  await assert.rejects(readErrors(logs.url, { sinceMs: NOW }, 100), /short of memory and refused the query once\. Run this again/);
});

test("another 400 is not asked again, and an argument's refusal still says the usage", async () => {
  const logs = await store({ refusals: Infinity, refusal: "cannot parse query" });
  await assert.rejects(errorsAnswer([], boardOver(logs.url), NOW), /answered 400: cannot parse query/);
  assert.equal(logs.queries.length, 1);
  assert.match(failureText(new BoardRefusal(400, "unit must be a unit's name")), /usage: atomaut errors/);
});

test("the three alert rules over error lines and the dashboard count a coded line as this list does", () => {
  assert.equal(read("provisioning/alerting/rules.yaml").split(CODE_KIND).length - 1, 3);
  assert.ok(read("dashboards/hosts-and-failures.json").includes(JSON.stringify(CODE_KIND).slice(1, -1)));
});
