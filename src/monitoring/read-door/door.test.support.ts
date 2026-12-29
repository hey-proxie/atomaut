/** A read door over stand-in stores that record every request, for the door's tests. */
import { writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, request as httpRequest, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { after } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createReadDoor } from "./door.ts";
import type { Asked, Rig, RigOptions, StoredLine, StoreReply } from "./door.test.types.ts";
import { FLOOR_FILE } from "./floor.ts";

export const NOW = Date.parse("2026-12-29T12:00:00.000Z");
export const ago = (ms: number): string => new Date(NOW - ms).toISOString();

const servers: Server[] = [];
after(() => {
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
});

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

/** A stand-in that records what it is asked and answers what `reply` says. */
export async function standIn(reply: (asked: Asked) => StoreReply | Promise<StoreReply>): Promise<{ url: string; asked: Asked[] }> {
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

export const jsonLines = (rows: readonly object[]): string => rows.map((row) => `${JSON.stringify(row)}\n`).join("");

export const matrix = (result: readonly object[]): string => JSON.stringify({ status: "success", data: { resultType: "matrix", result } });

const isWithin = (fields: URLSearchParams) => ({ time }: StoredLine): boolean => time >= (fields.get("start") ?? "") && time <= (fields.get("end") ?? "9");

/** A log store that holds `lines` and answers the queries of the door over the window each names. */
export function logStore(lines: readonly StoredLine[]): (asked: Asked) => StoreReply {
  return ({ fields }) => {
    const query = fields.get("query") ?? "";
    const held = lines.filter(isWithin(fields)).toSorted((one, two) => two.time.localeCompare(one.time));
    if (query.startsWith("event:in(failed, restart)")) return { text: "" };
    if (query.startsWith("level:=error")) return { text: jsonLines(held.map(({ text }) => ({ host: "agents", unit: "a.service", kind: text, total: "1", example: text }))) };
    const offset = Number(/ offset (\d+)/.exec(query)?.[1] ?? 0);
    const limit = Number(/ limit (\d+)/.exec(query)?.[1] ?? held.length);
    const match = /_msg:~("(?:\\.|[^"\\])*")/.exec(query)?.[1];
    const matching = match === undefined ? held : held.filter(({ text }) => new RegExp(JSON.parse(match) as string).test(text));
    return { text: jsonLines(matching.slice(offset, offset + limit).map(({ time, text }) => ({ _time: time, host: "agents", unit: "a.service", level: "error", _msg: text }))) };
  };
}

/** A door over a log store, a figure store and a collector, with a floor long past unless `floor` says otherwise. */
export async function rig({ logs = logStore([]), metrics = () => ({ text: matrix([]) }), floor = ago(30 * 86_400_000), limits }: RigOptions = {}): Promise<Rig> {
  const directory = temporaryDirectory("read-door-");
  if (floor !== null) writeFileSync(join(directory, FLOOR_FILE), `${floor}\n`);
  const [logStandIn, metricStandIn, collector] = [await standIn(logs), await standIn(metrics), await standIn(() => ({ status: 204, text: "" }))];
  const said: string[] = [];
  const door = createReadDoor({ directory, stores: { logs: logStandIn.url, metrics: metricStandIn.url, write: collector.url }, now: () => NOW, say: (line) => said.push(line), limits });
  const url = await listening(door);
  const read = async (path: string, parameters: Record<string, string> = {}) => {
    const response = await fetch(`${url}${path}?${new URLSearchParams(parameters).toString()}`);
    return { status: response.status, body: await response.json() as Record<string, never> };
  };
  return { url, read, said, directory, logs: logStandIn.asked, metrics: metricStandIn.asked, collector: collector.asked };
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
