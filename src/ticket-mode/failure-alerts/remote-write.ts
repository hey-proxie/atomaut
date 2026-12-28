// @ts-check
import type { Sample } from "./remote-write.types.ts";
/**
 * Numbers as a Prometheus remote-write request (HEY-289): the one form both ends of `tickets.monitoring.metrics` take. On the store host it is VictoriaMetrics itself; on a shipping host it is the store's
 * write-only door (`host/monitoring/vector/receive.yaml.in`), which takes remote write and nothing else. The request is a protobuf `WriteRequest` in a snappy block, written here so that the board needs no library.
 * @module
 */

/** The largest literal a snappy tag with a two-byte length holds. */
const LITERAL_BYTES = 65_536;
const LITERAL_WITH_TWO_BYTE_LENGTH = 61 << 2;
const VARINT_BITS = 128n;
const WIRE_DOUBLE = 1;
const WIRE_BYTES = 2;
const WIRE_VARINT = 0;

const varint = (value: number | bigint): Buffer => {
  const bytes: number[] = [];
  let left = BigInt(value);
  while (left >= VARINT_BITS) {
    bytes.push(Number((left % VARINT_BITS) | VARINT_BITS));
    left /= VARINT_BITS;
  }
  bytes.push(Number(left));
  return Buffer.from(bytes);
};

const tag = (field: number, wire: number): Buffer => varint(field * 8 + wire);
const bytesField = (field: number, value: Buffer): Buffer => Buffer.concat([tag(field, WIRE_BYTES), varint(value.length), value]);
const textField = (field: number, value: string): Buffer => bytesField(field, Buffer.from(value));

/** A `Label`: its `name` first, then its `value`. */
const label = ([name, value]: readonly [string, string]): Buffer => Buffer.concat([textField(1, name), textField(2, value)]);

/** The body of a remote-write request of `samples`, all taken at `at`, in ms. */
export const writeRequest = (samples: readonly Sample[], at: number): Buffer => snappyLiterals(Buffer.concat(samples.map((sample) => bytesField(1, series(sample, at)))));

/** A `TimeSeries`: its `labels` in the order of their names, which the protocol asks for, then its one sample, `value` at `at`. */
function series({ labels, value }: Sample, at: number): Buffer {
  const sorted = Object.entries(labels).toSorted(([a], [b]) => (a < b ? -1 : 1));
  return Buffer.concat([...sorted.map((pair) => bytesField(1, label(pair))), bytesField(2, point(value, at))]);
}

/** A `Sample` of `value` at `at`, in ms. */
function point(value: number, at: number): Buffer {
  const double = Buffer.alloc(8);
  double.writeDoubleLE(value);
  return Buffer.concat([tag(1, WIRE_DOUBLE), double, tag(2, WIRE_VARINT), varint(at)]);
}

/** `bytes` as a snappy block of literals only: valid snappy that compresses nothing, which a few hundred bytes do not need. */
export function snappyLiterals(bytes: Buffer): Buffer {
  const chunks: Buffer[] = [varint(bytes.length)];
  for (let from = 0; from < bytes.length; from += LITERAL_BYTES) chunks.push(...literalChunk(bytes.subarray(from, from + LITERAL_BYTES)));
  return Buffer.concat(chunks);
}

/** The tag and the bytes of one `literal`. */
function literalChunk(literal: Buffer): Buffer[] {
  const head = Buffer.from([LITERAL_WITH_TWO_BYTE_LENGTH, 0, 0]);
  head.writeUInt16LE(literal.length - 1, 1);
  return [head, literal];
}

/**
 * Send `samples` to the remote-write address under `metrics`, taken at `at`, in ms. THROWS when it is not reached or refuses them.
 * No connection is kept for the next send: left to its default, the store closes an idle one after 1 minute, about as long as the board waits between sends, and `fetch` fails a send that meets one it is closing (HEY-507).
 */
export async function sendSamples(metrics: string, samples: readonly Sample[], at: number): Promise<void> {
  const response = await fetch(`${metrics}/api/v1/write`, {
    method: "POST",
    headers: { connection: "close", "content-encoding": "snappy", "content-type": "application/x-protobuf", "x-prometheus-remote-write-version": "0.1.0" },
    body: new Uint8Array(writeRequest(samples, at)),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`${metrics} answered ${response.status}`);
}
