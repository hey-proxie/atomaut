/**
 * No line is lost when the receiving collector is killed or stopped (HEY-542), and a burst reaches it in posts of at most 1,000 lines. A real Vector runs from the rendered `vector.yaml` and `receive.yaml` over
 * this host's journal, a second one is the other host and sends with the shipped `logs` sink, and a stand-in store refuses or takes what arrives. Run with ATOMAUT_HOST_TESTS=1 and
 * ATOMAUT_VECTOR_BIN=<a Vector 0.64.0 binary> where `logger` writes to a journal this user reads: CI runs it where a change reaches it, and each night. It takes about 2 minutes.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, request, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { gunzipSync } from "node:zlib";

import { parse, stringify } from "yaml";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import type { OtherHost, PostedLine, Receiver, Restarted, RunningCollector, Serving, ShippedSinks, StandInStore, World } from "./collector-restart.host.types.ts";
import { binary, end, stopAll, vector, writeToJournal } from "./collector-restart-fixture.ts";
import { secretPatterns } from "./journal.ts";
import { receiveConfig, vectorConfig } from "./render.ts";
import type { Ports } from "./render.types.ts";
import { freePort, until, WAIT_MS } from "./store-fixture.ts";

const skip = binary !== undefined && process.env.ATOMAUT_HOST_TESTS === "1" ? false : "set ATOMAUT_HOST_TESTS=1 and ATOMAUT_VECTOR_BIN";

/** The lines of one kind that are inside the collector when it ends. */
const LINES = 200;
/** What `agents` wrote in the ten seconds before the kill. */
const BURST = 9687;
const TAG = `hey542-${process.pid}-${Date.now()}`;

const servers: Server[] = [];

after(() => {
  stopAll();
  for (const server of servers) server.close();
});

async function standInStore(): Promise<StandInStore> {
  const store: StandInStore = { ports: { logs: 0, metrics: 0 }, stored: new Set(), refused: new Set(), postSizes: [], isRefusing: false };
  const logs = await listen((incoming, body, answer) => takeLines(store, messagesOf(incoming, body), answer));
  const metrics = await listen((_incoming, _body, answer) => answer.writeHead(204).end());
  store.ports = { logs, metrics };
  return store;
}

async function listen(serve: Serving): Promise<number> {
  const server = createServer((incoming, answer) => {
    const chunks: Buffer[] = [];
    incoming.on("data", (chunk: Buffer) => { chunks.push(chunk); });
    incoming.on("end", () => serve(incoming, Buffer.concat(chunks), answer));
  });
  servers.push(server);
  const port = await freePort();
  await new Promise<void>((done) => { server.listen(port, "127.0.0.1", done); });
  return port;
}

function messagesOf(incoming: IncomingMessage, body: Buffer): string[] {
  const text = (incoming.headers["content-encoding"] === "gzip" ? gunzipSync(body) : body).toString("utf8");
  return text.split("\n").filter((line) => line !== "").map((line) => (JSON.parse(line) as PostedLine).message);
}

function takeLines(store: StandInStore, messages: readonly string[], answer: ServerResponse): void {
  const kept = store.isRefusing ? store.refused : store.stored;
  for (const message of messages) kept.add(message);
  if (!store.isRefusing) store.postSizes.push(messages.length);
  answer.writeHead(store.isRefusing ? 503 : 204).end();
}

/** The files of a collector that receives, rendered for `store`. */
async function receiverOf(store: StandInStore): Promise<Receiver> {
  const directory = temporaryDirectory("collector-restart-");
  const receive = { logs: await freePort(), metrics: await freePort() };
  writeFileSync(join(directory, "vector.yaml"), vectorConfig(join(directory, "vector-data"), secretPatterns(), store.ports));
  writeFileSync(join(directory, "receive.yaml"), receiveConfig({ ports: store.ports, receive }));
  mkdirSync(join(directory, "vector-data"));
  return { directory, receive };
}

/** Another host's collector: the shipped `logs` sink over the lines written to its input, posting to `ports`. */
function otherHost(ports: Ports): OtherHost {
  const directory = temporaryDirectory("collector-other-");
  const shipped = parse(vectorConfig(directory, secretPatterns(), ports)) as ShippedSinks;
  const config = join(directory, "vector.yaml");
  writeFileSync(config, stringify({
    data_dir: directory,
    sources: { numbered: { type: "stdin" } },
    transforms: { fields: { type: "remap", inputs: ["numbered"], source: '. = { "timestamp": now(), "message": .message, "host": "other", "unit": "numbered", "event": "log", "level": "info" }' } },
    sinks: { logs: { ...shipped.sinks.logs, inputs: ["fields"] } },
  }));
  return vector([config]);
}

const numbered = (kind: string, count: number): string[] => Array.from({ length: count }, (_, index) => `${TAG} ${kind} ${index}`);
const send = (other: OtherHost, lines: readonly string[]): void => void other.stdin?.write(`${lines.join("\n")}\n`);
const missing = (store: StandInStore, lines: readonly string[]): string[] => lines.filter((line) => !store.stored.has(line));

/** Waits until a line of the journal is in `store` and the collector whose folder is `directory` has noted its place, without which a restart starts at the present. */
async function untilJournalFollowed(store: StandInStore, { directory }: Receiver): Promise<void> {
  await until("a line of the journal is stored", async () => {
    writeToJournal(TAG, [`${TAG} first`]);
    await sleep(1000);
    return store.stored.has(`${TAG} first`) && existsSync(join(directory, "vector-data/journal/checkpoint.txt"));
  });
}

test("every line of the journal and of another host is stored after a hard kill and after a stop with the store away", { skip, timeout: 2 * WAIT_MS }, async () => {
  const store = await standInStore();
  const receiver = await receiverOf(store);
  const other = otherHost(receiver.receive);
  const collector = start(receiver);
  await untilJournalFollowed(store, receiver);
  const killed = await restartedOver("SIGKILL", { store, receiver, other, collector });
  assert.deepEqual(missing(store, killed.lines), [], "lost over a hard kill");
  const stopped = await restartedOver("SIGTERM", { store, receiver, other, collector: killed.collector });
  assert.deepEqual(missing(store, stopped.lines), [], "lost over a stop");
});

/** Ends the running `collector` with `signal` while the `store` refuses and lines of the journal and of the `other` host are inside it, starts the `receiver` again, and returns it with the lines that must be stored. */
async function restartedOver(signal: NodeJS.Signals, { store, receiver, other, collector }: World): Promise<Restarted> {
  const [local, remote] = [numbered(`${signal} local`, LINES), numbered(`${signal} remote`, LINES)];
  Object.assign(store, { isRefusing: true });
  writeToJournal(TAG, local);
  send(other, remote);
  await until(`lines of both kinds are inside the collector before ${signal}`, async () => [local, remote].every((lines) => lines.some((line) => store.refused.has(line))));
  await end(collector, signal);
  Object.assign(store, { isRefusing: false });
  const restarted = start(receiver);
  await settled(store, [...local, ...remote]);
  return { collector: restarted, lines: [...local, ...remote] };
}

function start({ directory }: Receiver): RunningCollector {
  return vector([join(directory, "vector.yaml"), join(directory, "receive.yaml")]);
}

/** Waits until each of `lines` is in `store`, and gives up without an error: the assertion that follows names the lines that are missing. */
async function settled(store: StandInStore, lines: readonly string[]): Promise<void> {
  try {
    await until("every line is stored", async () => missing(store, lines).length === 0);
  } catch {
    return;
  }
}

/** A door before `port` that notes in `sizes` how many lines each post held, and answers what the collector answers. */
function countingDoor(port: number, sizes: number[]): Promise<number> {
  return listen((incoming, body, answer) => {
    sizes.push(messagesOf(incoming, body).length);
    const onward = request({ host: "127.0.0.1", port, method: incoming.method, path: incoming.url, headers: incoming.headers }, (answered) => {
      answer.writeHead(answered.statusCode ?? 502);
      answered.pipe(answer);
    });
    onward.on("error", () => answer.writeHead(502).end());
    onward.end(body);
  });
}

test("a burst reaches the receiver in posts of at most 1,000 lines, which passes them on in posts of at most 1,000, and every line arrives", { skip, timeout: WAIT_MS }, async () => {
  const store = await standInStore();
  const receiver = await receiverOf(store);
  const sizes: number[] = [];
  const door = await countingDoor(receiver.receive.logs, sizes);
  start(receiver);
  const burst = numbered("burst", BURST);
  send(otherHost({ logs: door, metrics: receiver.receive.metrics }), burst);
  await settled(store, burst);
  assert.deepEqual(missing(store, burst), [], "lines of the burst that never arrived");
  assert.ok(Math.max(...sizes) <= 1000, `a post to the receiver held ${Math.max(...sizes)} lines`);
  assert.ok(Math.max(...store.postSizes) <= 1000, `a post to the store held ${Math.max(...store.postSizes)} lines`);
});
