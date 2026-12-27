import { test } from "node:test";
import assert from "node:assert/strict";
import { diskHeadroom, lowResources, readFilesystems, MIN_FREE_FRACTION, WATCHED_MOUNTS } from "./disk-headroom.ts";
import { CAUSES, JUDGMENT_CAUSES, START_CAUSES } from "../failures/cause-declaration.ts";
import { profileFor } from "../worker-profile.ts";

const BLOCK = 4096;
const TOTAL = 1000;
/**
 * What `fs.statfsSync` returns, with `bavail` blocks and `ffree` inodes free out of `TOTAL` of each.
 * @param bavail the blocks free, out of `TOTAL`
 * @param ffree the inodes free, out of `files`
 * @param files the inodes in all, `TOTAL` by default
 */
const stat = (bavail: number, ffree: number, files = TOTAL) => ({ bsize: BLOCK, blocks: TOTAL, bavail, files, ffree });
/** 70% of the bytes and 90% of the inodes free: healthy on both, and the shape every "low" case below changes ONE field of. */
const BYTES_OK = 700;
const INODES_OK = 900;
const HEALTHY = stat(BYTES_OK, INODES_OK);
const ONE_FS = () => 1;

const headroom = (s: ReturnType<typeof stat>, mounts = ["/"]) => diskHeadroom({ mounts, statfs: () => s, deviceOf: ONE_FS });

test("#2163 (a): NO FREE INODES WITH 70% OF THE BYTES FREE fires -- the outage itself", () => {
  const { low } = headroom(stat(BYTES_OK, 0));
  assert.deepEqual(low.map((f) => [f.resource, f.free, f.total]), [["inodes", 0, TOTAL]],
    "inodes alone, and the bytes are NOT reported: the two are judged separately");
});

test("#2163 (b): NO FREE BYTES WITH PLENTY OF INODES fires", () => {
  const { low } = headroom(stat(0, INODES_OK));
  assert.deepEqual(low.map((f) => [f.resource, f.free, f.total]), [["bytes", 0, TOTAL * BLOCK]]);
});

test("#2163 (c): BOTH HEALTHY is silent -- the emptiness the two above are the control for", () => {
  assert.deepEqual(headroom(HEALTHY), { low: [], unreadable: [] });
});

test("#2163 (d): a filesystem reporting ZERO TOTAL INODES has no inode limit, and is silent", () => {
  const unlimited = stat(BYTES_OK, 0, 0);
  assert.equal(readFilesystems({ mounts: ["/"], statfs: () => unlimited, deviceOf: ONE_FS }).readings[0].inodesTotal, null,
    "zero total is read as 'no limit', not as zero free");
  assert.deepEqual(headroom(unlimited).low, [], "read naively (0 free of 0) this is a permanent false alarm");
  assert.equal(headroom(stat(BYTES_OK, 0, TOTAL)).low.length, 1);
});

test("#2163: both resources low is TWO findings, never one combined figure", () => {
  assert.deepEqual(headroom(stat(0, 0)).low.map((f) => f.resource), ["bytes", "inodes"]);
});

test("#2163: exactly the floor is not low; one below it is", () => {
  const atFloor = TOTAL * MIN_FREE_FRACTION;
  assert.deepEqual(headroom(stat(atFloor, atFloor)).low, [], "10.0% free is not below 10%");
  assert.deepEqual(headroom(stat(atFloor - 1, atFloor - 1)).low.map((f) => f.resource), ["bytes", "inodes"]);
});

test("#2163: a figure that is not a finite number is not 'low' -- absence is not proof", () => {
  const reading = { mounts: ["/"], bytesFree: NaN, bytesTotal: 1000, inodesFree: NaN, inodesTotal: 1000 };
  assert.deepEqual(lowResources(reading), []);
  assert.deepEqual(lowResources({ ...reading, bytesTotal: 0 }), [], "zero total bytes is no measurement either");
});

test("#2163: `/` and `/tmp` on ONE filesystem are read once and reported once, naming both", () => {
  let reads = 0;
  const got = diskHeadroom({ mounts: ["/", "/tmp"], statfs: () => (reads++, stat(BYTES_OK, 0)), deviceOf: ONE_FS });
  assert.equal(reads, 1, "one statfs for one filesystem");
  assert.deepEqual(got.low.map((f) => [f.mounts, f.resource]), [[["/", "/tmp"], "inodes"]]);
});

const statfs = (m: string) => (m === "/tmp" ? stat(BYTES_OK, 0) : HEALTHY);

test("#2163: `/tmp` on a filesystem of its own is read as its own, and only it is reported", () => {
  const got = diskHeadroom({ mounts: ["/", "/tmp"], statfs, deviceOf: (m) => (m === "/tmp" ? 2 : 1) });
  assert.deepEqual(got.low.map((f) => [f.mounts, f.resource]), [[["/tmp"], "inodes"]]);
});

test("#2163: a mount that cannot be read is named as unreadable -- neither low nor healthy", () => {
  const got = diskHeadroom({ mounts: ["/", "/gone"], statfs: () => HEALTHY,
    deviceOf: (m) => { if (m === "/gone") throw new Error("ENOENT: no such file\n    at stat"); return 1; } });
  assert.deepEqual(got, { low: [], unreadable: [{ mount: "/gone", reason: "ENOENT: no such file" }] });
});

test("#2163: the watched mounts are `/` and `/tmp`, and the REAL host answers for both without throwing", () => {
  assert.deepEqual([...WATCHED_MOUNTS], ["/", "/tmp"]);
  const real = readFilesystems();
  assert.equal(real.unreadable.length, 0, `unreadable: ${JSON.stringify(real.unreadable)}`);
  assert.ok(real.readings.length > 0, "the real statfs returned a reading, so the tests above are not about a stub");
  const readingCovers = real.readings.flatMap((r) => r.mounts).toSorted((a, b) => Number(a > b) - Number(a < b));
  assert.deepEqual(readingCovers, ["/", "/tmp"], "every watched mount is accounted for exactly once");
});

test("#2163: it is a JUDGMENT cause, not a START cause, and its profile exists and refuses nothing", () => {
  assert.ok(CAUSES.includes("disk-headroom-low"));
  assert.ok(JUDGMENT_CAUSES.includes("disk-headroom-low"), "re-asked on the judgment window, not every twenty minutes");
  assert.ok(!START_CAUSES.includes("disk-headroom-low"), "a drain must not withhold the report that the disk is full");
  assert.equal("refusal" in profileFor("disk-headroom-low"), false);
});
