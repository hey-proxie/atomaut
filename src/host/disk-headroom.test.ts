// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every read here is an injected seam; nothing imported reaches the real `gh` or `herdr`. The real gate and `wake` run in `disk-headroom.e2e.test.ts`
import { test } from "node:test";
import assert from "node:assert/strict";
import { diskHeadroom, lowResources, readFilesystems, MIN_FREE_FRACTION, WATCHED_MOUNTS } from "./disk-headroom.ts";
import { CAUSES, JUDGMENT_CAUSES, START_CAUSES } from "../failures/cause-declaration.ts";
import { diskHeadroomOrders, diskHeadroomTick } from "../work-gate/causes/org-health-host.ts";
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
const FIVE_PERCENT_FREE = 50;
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

const LOW_INODES = headroom(stat(BYTES_OK, 0), ["/", "/tmp"]).low;

test("#2163: the order goes to `ceo`, is keyed on WHICH resource of WHICH filesystem, and says what to read", () => {
  const [order] = diskHeadroomOrders(LOW_INODES);
  assert.equal(order.session, "ceo");
  assert.equal(order.cause, "disk-headroom-low");
  assert.equal(order.causeKey, "ceo/disk-headroom-low/root+tmp:inodes");
  assert.match(order.prompt, /FREE INODES: 0 of 1,000 \(0\.0%\)/);
  assert.match(order.prompt, /df -i \/ \/tmp/, "the inode reading is named -- `df -h` alone cannot see this outage");
  assert.match(order.prompt, /prune-tmp\.ts/);
  assert.doesNotMatch(order.prompt, /needs:chairman|@-mention/, "A11-499: a full disk is not parked on a person");
  assert.deepEqual(diskHeadroomOrders([]), [], "nothing low, no order");
});

test("#2163: a persisting condition keeps its key; a SECOND resource going low is a new question", () => {
  const key = (low: typeof LOW_INODES) => diskHeadroomOrders(low)[0].causeKey;
  const keyAt = (bavail: number, ffree: number, mounts = ["/", "/tmp"]) => key(headroom(stat(bavail, ffree), mounts).low);
  assert.equal(keyAt(BYTES_OK, 0), keyAt(BYTES_OK, FIVE_PERCENT_FREE),
    "0 and 5% inodes free are the same question, so the judgment window holds");
  assert.notEqual(key(LOW_INODES), keyAt(0, 0));
  assert.notEqual(key(LOW_INODES), keyAt(BYTES_OK, 0, ["/"]), "a different mount is a different key");
});

test("#2163: it is a JUDGMENT cause, not a START cause, and its profile exists and refuses nothing", () => {
  assert.ok(CAUSES.includes("disk-headroom-low"));
  assert.ok(JUDGMENT_CAUSES.includes("disk-headroom-low"), "re-asked on the judgment window, not every twenty minutes");
  assert.ok(!START_CAUSES.includes("disk-headroom-low"), "a drain must not withhold the report that the disk is full");
  assert.equal("refusal" in profileFor("disk-headroom-low"), false);
});

test("#2163: the tick says on stderr what is low, returns the order, and says nothing when healthy", () => {
  const said: string[] = [];
  const orders = diskHeadroomTick({ read: () => ({ low: LOW_INODES, unreadable: [] }), log: (line) => { said.push(line); } });
  assert.equal(orders.length, 1);
  assert.deepEqual(said, ["DISK LOW: / + /tmp  FREE INODES: 0 of 1,000 (0.0%)\n"]);

  const quiet: string[] = [];
  assert.deepEqual(diskHeadroomTick({ read: () => ({ low: [], unreadable: [] }), log: (line) => { quiet.push(line); } }), []);
  assert.deepEqual(quiet, [], "healthy is silent on stderr too");
});

test("#2163: an unreadable mount is said on stderr and yields no order; a reader that throws does not stop the gate", () => {
  const said: string[] = [];
  const orders = diskHeadroomTick({ read: () => ({ low: [], unreadable: [{ mount: "/gone", reason: "ENOENT" }] }),
    log: (line) => { said.push(line); } });
  assert.deepEqual(orders, []);
  assert.match(said[0], /could not read \/gone \(ENOENT\) -- neither reported low nor counted healthy/);

  const crashed: string[] = [];
  assert.deepEqual(diskHeadroomTick({ read: () => { throw new Error("statfs exploded\nstack"); }, log: (line) => { crashed.push(line); } }), []);
  assert.match(crashed[0], /could not run \(statfs exploded\) -- no order this tick/);
});
