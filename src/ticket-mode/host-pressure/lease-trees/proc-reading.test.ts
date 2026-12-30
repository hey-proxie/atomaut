// @ts-check
/** HEY-584: what ends during a look, and what is refused */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { LeaseUses } from "../lease-trees.types.ts";
import { MB, PASS, read, withPass } from "./shell-host.test.support.ts";

/** What is read of a pass of 800 MB whose `path` fails with `code`. */
async function readFailing(path: string, code: string): Promise<LeaseUses> {
  const host = withPass(800 * MB);
  host.fail(path, code);
  return read(host);
}

test("HEY-584: a process or cgroup that ends during the look is left out, not unread", async () => {
  const gone = ["/proc/12/stat", "/proc/12/cgroup", "/proc/11/status", `/sys/fs/cgroup${PASS}/cgroup.procs`];
  const uses = await Promise.all(gone.map((path) => readFailing(path, "ESRCH")));
  assert.deepEqual(uses.map((each) => "unread" in each.l1), gone.map(() => false));
});

test("HEY-584: what is refused makes the use unread, never 0: /proc, a descendant's cgroup or figures", async () => {
  const refused = ["/proc", "/proc/10/stat", "/proc/12/cgroup", "/proc/11/status", `/sys/fs/cgroup${PASS}/cgroup.procs`, `/sys/fs/cgroup${PASS}/memory.current`];
  const uses = await Promise.all(refused.map((path) => readFailing(path, "EACCES")));
  assert.deepEqual(uses, refused.map(() => ({ l1: { unread: true } })));
});
