/** A read door over stand-in stores that record every request, for the door's tests. */
import { writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, request as httpRequest, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { after } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { AnswerBody, Answered, Asked, Reply, Rig, RigOptions, StandIn, StoredLine, StoredMetric } from "./door.test.types.ts";
import { createReadDoor } from "./door.ts";
import { FLOOR_FILE } from "./log-reads/floor.ts";

export const NOW = Date.parse("2026-12-29T12:00:00.000Z");
export const ago = (ms: number): string => new Date(NOW - ms).toISOString();

const servers: Server[] = [];
after(() => {
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
});

export const jsonLines = (rows: readonly object[]): string => rows.map((row) => `${JSON.stringify(row)}\n`).join("");

export const matrix = (result: readonly object[]): string => JSON.stringify({ status: "success", data: { resultType: "matrix", result } });

/**
 * A door over a log store that answers as `logs`, a figure store as `metrics`, and a collector, with a floor long past unless `floor` says otherwise (empty for none), the `limits` given, and `write` for the collector's address when given.
 */
export async function rig({ logs = logStore([]), metrics = figureStore([]), floor = ago(30 * 86_400_000), limits, write }: RigOptions = {}): Promise<Rig> {
  const directory = temporaryDirectory("read-door-");
  if (floor !== "") writeFileSync(join(directory, FLOOR_FILE), `${floor}\n`);
  const stores = await Promise.all([standIn(logs), standIn(metrics), standIn(() => ({ status: 204, text: "" }))]);
  const [logStandIn, metricStandIn, collector] = stores;
  const said: string[] = [];
  const say = (line: string): void => void said.push(line);
  const door = createReadDoor({ directory, stores: { logs: logStandIn.url, metrics: metricStandIn.url, write: write ?? collector.url }, now: () => NOW, say, limits });
  const url = await listening(door);
  const read = (path: string, parameters: Record<string, string> = {}) => answerOf(`${url}${path}?${new URLSearchParams(parameters).toString()}`);
  return { url, read, said, directory, logs: logStandIn.asked, metrics: metricStandIn.asked, collector: collector.asked };
}

async function answerOf(url: string): Promise<Answered> {
  const response = await fetch(url);
  const body = await response.json() as AnswerBody;
  return { status: response.status, body, texts: (body.lines ?? []).map(({ text }) => text), examples: (body.errors ?? []).map(({ example }) => example) };
}

/** A figure store that holds `result`: it lists its labels, and answers a query with the series that the query's extra filter leaves. */
export function figureStore(result: readonly StoredMetric[]): Reply {
  return ({ path, fields }) => {
    if (path === "/api/v1/labels") return listOf(result.flatMap(({ metric }) => Object.keys(metric)));
    const label = /^\/api\/v1\/label\/([^/]+)\/values$/.exec(path)?.[1];
    if (label !== undefined) return listOf(result.flatMap(({ metric }) => metric[label] ?? []));
    return { text: matrix(result.filter(({ metric }) => !isExcluded(metric, fields.get("extra_filters[]") ?? ""))) };
  };
}

const listOf = (all: readonly string[]) => ({ text: JSON.stringify({ status: "success", data: [...new Set(all)] }) });

const isExcluded = (metric: Readonly<Record<string, string>>, filter: string): boolean =>
  filter.matchAll(/(\w+)!=("(?:\\.|[^"\\])*")/g).some(([, name = "", value = ""]) => metric[name] === JSON.parse(value));

/** A log store that holds `lines` and answers the queries of the door over the window each names. */
export function logStore(lines: readonly StoredLine[]): Reply {
  return ({ fields }) => {
    const query = fields.get("query") ?? "";
    if (query.startsWith("event:in(failed, restart)")) return { text: "" };
    const held = heldFor(lines, fields);
    if (!query.startsWith("level:=error")) return { text: pageText(held, query) };
    return { text: jsonLines(held.map(({ text }) => ({ host: "agents", unit: "a.service", kind: text, total: "1", example: text }))) };
  };
}

/** The `lines` in the window `fields` name, newest first. */
function heldFor(lines: readonly StoredLine[], fields: URLSearchParams): StoredLine[] {
  const [start, end] = [fields.get("start") ?? "", fields.get("end") ?? "9"];
  return lines.filter(({ time }) => time >= start && time <= end).toSorted((one, two) => two.time.localeCompare(one.time));
}

/** The page of `held` that `query` asks for, of the lines its text filter matches. */
function pageText(held: readonly StoredLine[], query: string): string {
  const offset = Number(/ offset (\d+)/.exec(query)?.[1] ?? 0);
  const limit = Number(/ limit (\d+)/.exec(query)?.[1] ?? held.length);
  const match = /_msg:~("(?:\\.|[^"\\])*")/.exec(query)?.[1] ?? '""';
  const pattern = new RegExp(JSON.parse(match) as string);
  const page = held.filter(({ text }) => pattern.test(text)).slice(offset, offset + limit);
  return jsonLines(page.map(({ time, text }) => ({ _time: time, host: "agents", unit: "a.service", level: "error", _msg: text })));
}

/** A stand-in that records what it is asked and answers what `reply` says. */
export async function standIn(reply: Reply): Promise<StandIn> {
  const asked: Asked[] = [];
  const answer = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const body = await bodyOf(request);
    const one: Asked = { method: request.method ?? "", path: request.url ?? "", headers: request.headers, body, fields: new URLSearchParams(body.toString("utf8")) };
    asked.push(one);
    const { status = 200, text } = await reply(one);
    response.writeHead(status);
    response.end(text);
  };
  return { url: await listening(createServer((request, response) => void answer(request, response))), asked };
}

async function listening(server: Server): Promise<string> {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function bodyOf(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/** The status of `method` on `path` of the door at `url`, the path sent as it stands. */
export function statusOf(url: string, method: string, path: string): Promise<number> {
  const { hostname, port } = new URL(url);
  return new Promise((resolve, reject) => {
    const request = httpRequest({ hostname, port, method, path, agent: false }, (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    });
    request.on("error", reject);
    request.end();
  });
}
