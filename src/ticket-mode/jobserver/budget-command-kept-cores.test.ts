/** HEY-655: `budget run` says which leases keep their cores, and the board is told of it over its socket */
import assert from "node:assert/strict";
import { test } from "node:test";

import { command, serveOn } from "./budget-command.test.support.ts";
import { main } from "./budget-command.ts";
import type { Made, While } from "./budget-command-kept-cores.test.types.ts";
import { until } from "./desk.test.support.ts";
import type { Lease } from "./index.types.ts";
import { connectJobserver } from "./socket/client.ts";

/** Run `words` under `budget run` with a made board, and do `act` while the command runs. */
async function during(words: readonly string[], act: While): Promise<Made> {
  const made = await command();
  const run = async (): Promise<number> => (await act(made), 0);
  await main(["run", "--name=verify", "--", ...words], { ...made.deps, run });
  return made;
}

test("HEY-655: a run whose command names break check is booked as one that keeps its cores, and is told so", async () => {
  let held: Lease["coresUsed"];
  const made = await during(["sh", "-c", "atomaut break-check -- true"], ({ desk }) => void (held = desk.leases()[0].coresUsed));
  assert.equal(held?.hasParts, true);
  assert.ok(made.err.includes("budget: these cores are kept: a command that runs break-check gives none back to an ask that waits"), made.err.join("\n"));
});

test("HEY-655: any other run that names no cores is told it may give them back, and the board told over its socket keeps them from then on", async () => {
  const answers: unknown[] = [];
  const made = await during(["sh", "all.sh"], async ({ desk, path, world }) => {
    Object.assign(world, { runs: 0 });
    const client = await connectJobserver(path);
    const { pid, jobs } = desk.leases()[0];
    answers.push(await client.keep(pid), jobs, await client.keep(pid + 1), desk.leases()[0].coresUsed?.hasParts);
    client.close();
  });
  const [kept, jobs, refused, isMarked] = answers;
  assert.deepEqual([kept, refused, isMarked], [{ ok: true, jobs }, { ok: false, reason: "no lease to keep whole" }, true]);
  assert.ok(made.err.some((line) => line.startsWith("budget: no --jobs named, so cores may go back")), made.err.join("\n"));
});

test("HEY-655: a suite's run is not one that keeps its cores, whatever its command names", async () => {
  let held: Lease["coresUsed"];
  const made = await command();
  const run = async (): Promise<number> => ((held = made.desk.leases()[0].coresUsed), 0);
  await main(["run", "--name=verify", "--suite", "--", "sh", "-c", "atomaut break-check -- true"], { ...made.deps, run });
  assert.equal(held?.hasParts, undefined);
});

test("HEY-655: a share taken while the board is away is told to it as one that keeps its cores", async () => {
  const { deps, desk, path, world } = await command({ served: false });
  let held: Lease["coresUsed"];
  const run = async (): Promise<number> => {
    await serveOn(path, { desk, world });
    await until(() => desk.leases().length === 1);
    held = desk.leases()[0].coresUsed;
    return 0;
  };
  await main(["run", "--name=verify", "--", "atomaut", "break-check"], { ...deps, run, pause: () => new Promise((done) => setTimeout(done, 1)) });
  assert.equal(held?.hasParts, true);
});
