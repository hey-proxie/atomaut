// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the download is a zip made in memory, and the binary is written to a map
import { test } from "node:test";
import assert from "node:assert/strict";
import { crc32, deflateRawSync } from "node:zlib";
import { bunAsset, bunReleaseUrl, ensureBun, findBun, zipEntry } from "./bun.ts";
import type { BunDependencies, BunDownloadProbe, ZipMember, ZipMemberOptions, ZipWriteOptions } from "./bun.types.ts";

const DELETE_CHARACTER = "\u{7F}";
const BINARY = Buffer.from(`${DELETE_CHARACTER}ELF pretend bun `.repeat(200));

test("the bun binary is read out of the release zip, deflated or stored, by its name under the release's folder", () => {
  const zip = makeZip({ "bun-linux-x64/": Buffer.alloc(0), "bun-linux-x64/bun": BINARY });
  assert.deepEqual(zipEntry(zip, "bun"), BINARY);
  assert.deepEqual(zipEntry(makeZip({ "bun-darwin-aarch64/bun": BINARY }, { store: true }), "bun"), BINARY);
});

test("a zip that is cut short, damaged or without bun is refused, never written as a bun that will not start", () => {
  const zip = makeZip({ "bun-linux-x64/bun": BINARY }, { store: true });
  assert.throws(() => zipEntry(zip.subarray(0, -30), "bun"), /not a zip file/);
  const corrupt = Buffer.from(zip);
  corrupt[60] ^= 0xff;
  assert.throws(() => zipEntry(corrupt, "bun"), /does not match its checksum/);
  assert.throws(() => zipEntry(makeZip({ "bun-linux-x64/bunx": BINARY }), "bun"), /holds no bun/);
  assert.throws(() => zipEntry(Buffer.from("<html>rate limited</html>"), "bun"), /not a zip file/);
});

test("the release asset is named as bun names it, and an unsupported machine is refused", () => {
  assert.equal(bunAsset("darwin", "arm64"), "bun-darwin-aarch64");
  assert.equal(bunAsset("linux", "x64"), "bun-linux-x64");
  assert.equal(bunAsset("linux", "arm64"), "bun-linux-aarch64");
  assert.equal(bunReleaseUrl("bun-linux-x64"), "https://github.com/oven-sh/bun/releases/latest/download/bun-linux-x64.zip");
  assert.throws(() => bunAsset("win32", "x64"), /no build for win32/);
  assert.throws(() => bunAsset("linux", "ia32"), /no build for linux on ia32/);
});

function dependencies(present: string[]) {
  const written = new Map<string, Buffer>();
  const asked: string[] = [];
  const value: BunDependencies = {
    home: "/h", env: { PATH: "/usr/local/bin:/usr/bin" }, platform: "linux", arch: "x64",
    exists: (path) => present.includes(path),
    download: async (url) => { asked.push(url); return makeZip({ "bun-linux-x64/bun": BINARY }); },
    writeExecutable: (path, data) => { written.set(path, data); },
  };
  return { deps: value, written, asked };
}

/**
 * A zip holding `entries`, each deflated or stored, as `zip` would write it.
 * @param entries each file's bytes, keyed by its name in the zip
 * @param options how the members are written
 * @param options.store leave each member uncompressed, instead of deflated
 */
function makeZip(entries: Record<string, Buffer>, { store = false }: ZipWriteOptions = {}): Buffer {
  const members: ZipMember[] = [];
  for (const [name, data] of Object.entries(entries)) {
    const offset = members.reduce((sum, { local }) => sum + local.length, 0);
    members.push(zipMember(name, data, { store, offset }));
  }
  const locals = Buffer.concat(members.map(({ local }) => local));
  const directory = Buffer.concat(members.map(({ central }) => central));
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(members.length, 8);
  end.writeUInt16LE(members.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(locals.length, 16);
  return Buffer.concat([locals, directory, end]);
}

/** One entry's bytes: its local record, which starts `offset` bytes into the zip, and its directory record. `name` and `data` are the file's, and `store` leaves it uncompressed. */
function zipMember(name: string, data: Buffer, { store, offset }: ZipMemberOptions): ZipMember {
  const body = store ? data : deflateRawSync(data);
  const nameBytes = Buffer.from(name);
  const local = recordOf(30, [[0, 32, 0x04034b50], [8, 16, store ? 0 : 8], [14, 32, crc32(data)], [18, 32, body.length], [22, 32, data.length], [26, 16, nameBytes.length]]);
  const central = recordOf(46, [[0, 32, 0x02014b50], [10, 16, store ? 0 : 8], [16, 32, crc32(data)], [20, 32, body.length], [24, 32, data.length], [28, 16, nameBytes.length], [42, 32, offset]]);
  return { local: Buffer.concat([local, nameBytes, body]), central: Buffer.concat([central, nameBytes]) };
}

/**
 * A little-endian record of `size` bytes, with each `[offset, bits, value]` field written at its offset; `bits` is 16 or 32.
 * @param size the record's length in bytes
 * @param fields the values to write, each as `[offset, bits, value]`
 */
function recordOf(size: number, fields: [offset: number, bits: 16 | 32, value: number][]): Buffer {
  const record = Buffer.alloc(size);
  for (const [offset, bits, value] of fields) {
    if (bits === 32) record.writeUInt32LE(value, offset);
    else record.writeUInt16LE(value, offset);
  }
  return record;
}

test("ensureBun downloads nothing when ~/.bun/bin/bun or a bun on PATH is there", async () => {
  for (const present of ["/h/.bun/bin/bun", "/usr/bin/bun"]) await assertNothingDownloaded(present, dependencies([present]));
  assert.equal(findBun("/h", "relative:/usr/bin", (path) => path === "relative/bun"), null, "a relative PATH entry is not looked in");
});

async function assertNothingDownloaded(present: string, { deps: bunDependencies, asked }: BunDownloadProbe): Promise<void> {
  assert.deepEqual(await ensureBun(bunDependencies), { path: present, installed: false });
  assert.deepEqual(asked, []);
}

test("ensureBun installs the release's bun into ~/.bun/bin when there is none, with no unzip and no sudo", async () => {
  const { deps: bunDependencies, written, asked } = dependencies([]);
  assert.deepEqual(await ensureBun(bunDependencies), { path: "/h/.bun/bin/bun", installed: true });
  assert.deepEqual(asked, ["https://github.com/oven-sh/bun/releases/latest/download/bun-linux-x64.zip"]);
  assert.deepEqual(written.get("/h/.bun/bin/bun"), BINARY);
});
