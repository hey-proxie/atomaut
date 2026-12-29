/**
 * A stand-in VictoriaLogs over a list of lines, for the tests of `ticket:journal` (HEY-582): it answers the queries `journal.ts` asks, over the lines from `start` to `end`.
 * @module
 */
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

import type { StandInStore, StoredLine } from "./journal-store-fixture.types.ts";

const BUCKET_MS = 10 * 60_000;

export async function standInStore(lines: StoredLine[] = []): Promise<StandInStore> {
  const queries: URLSearchParams[] = [];
  const server = createServer((request, response) => void answer(request, response, { lines, queries }));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");
  return { url: `http://127.0.0.1:${address.port}`, queries, lines, close: () => server.close() };
}

async function answer(request: IncomingMessage, response: ServerResponse, { lines, queries }: Pick<StandInStore, "lines" | "queries">): Promise<void> {
  let body = "";
  for await (const chunk of request) body += chunk;
  const asked = new URLSearchParams(body);
  queries.push(asked);
  response.end(rowsOf(asked, lines).map((row) => `${JSON.stringify(row)}\n`).join(""));
}

/** The value `query` holds `field` to with `operator`, unquoted, or undefined when it does not name it. */
const named = (query: string, field: string, operator: string): string | undefined => {
  const quoted = new RegExp(String.raw`${field}:${operator}("(?:[^"\\]|\\.)*")`).exec(query)?.[1];
  return quoted === undefined ? undefined : (JSON.parse(quoted) as string);
};

function rowsOf(asked: URLSearchParams, lines: readonly StoredLine[]): object[] {
  const query = asked.get("query") ?? "";
  const from = Date.parse(asked.get("start") ?? "");
  const to = asked.has("end") ? Date.parse(asked.get("end") ?? "") : Infinity;
  const host = named(query, "host", "=");
  const unit = named(query, "unit", "=");
  const pattern = named(query, "_msg", "~");
  const held = lines.filter((line) => line.at >= from && line.at <= to && (host === undefined || line.host === host) && (unit === undefined || line.unit === unit)
    && (pattern === undefined || new RegExp(pattern).test(line.text)));
  return answeredBy(query, held);
}

function answeredBy(query: string, held: readonly StoredLine[]): object[] {
  if (query.includes("stats by (host)")) return new Set(held.map(({ host }) => host)).values().map((host) => ({ host, lines: "1" })).toArray();
  if (query.includes("stats by (_time:10m)")) return bucketsOf(held);
  if (query.includes("stats count()")) return [{ n: String(held.length) }];
  const limit = Number(/limit (\d+)/.exec(query)?.[1]);
  return held.toSorted((a, b) => b.at - a.at).slice(0, limit).map(({ at, unit, text }) => ({ _time: new Date(at).toISOString(), unit, _msg: text }));
}

function bucketsOf(held: readonly StoredLine[]): object[] {
  const times = new Map<number, number[]>();
  for (const { at } of held) times.set(Math.floor(at / BUCKET_MS), [...(times.get(Math.floor(at / BUCKET_MS)) ?? []), at]);
  return times.values().map((each) => ({ first: new Date(Math.min(...each)).toISOString(), last: new Date(Math.max(...each)).toISOString() })).toArray();
}
