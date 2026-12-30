/**
 * A range of a file's bytes, read and counted.
 */

import { closeSync,openSync, readSync } from "node:fs";

import type { RangeRead } from "./byte-range.types.ts";

/**
 * Read `[start, end)` of a file, counting what was read: the report says how many bytes a run touched, so "only what changed" is a measurement.
 * @param reading the file, the range, and the counter
 * @param reading.file the file to read
 * @param reading.start the first byte to read
 * @param reading.end the byte after the last one to read
 * @param reading.meter the counter that the bytes read are added to
 */
export function readRange({ file, start, end, meter }: RangeRead) {
  const buffer = Buffer.alloc(Math.max(0, end - start));
  readIntoAndClose(openSync(file, "r"), buffer, start);
  meter.add(buffer.length);
  return buffer;
}

function readIntoAndClose(descriptor: number, buffer: Buffer, start: number) {
  try {
    readSync(descriptor, buffer, 0, buffer.length, start);
  } finally {
    closeSync(descriptor);
  }
}

/** The bytes an ingest has read from transcripts, counted as each range is read. */
export class ByteMeter {
  #bytes = 0;

  add(bytes: number): void {
    this.#bytes += bytes;
  }

  get bytes(): number {
    return this.#bytes;
  }
}
