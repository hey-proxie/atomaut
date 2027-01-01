import assert from "node:assert/strict";
import { test } from "node:test";

import { settingsReader } from "./stage-settings.ts";

const reading = (competitive: unknown) => {
  const said: string[] = [];
  const read = settingsReader({ path: "/host.json", text: () => JSON.stringify({ tickets: { competitive } }), log: (line) => { said.push(line); } });
  return { read, said };
};

test("HEY-641: the stage takes the setting, and refuses a key the board would ignore, saying its name once", () => {
  assert.equal(reading({ enabled: true, maxUsd: 2 }).read()?.maxUsd, 2);
  assert.equal(reading(undefined).read(), undefined);
  const { read, said } = reading({ enabled: true, maxUsd: 2, maxUSD: 900 });
  assert.equal(read(), undefined);
  assert.equal(read(), undefined);
  assert.equal(said.length, 1);
  assert.match(said[0], /tickets\.competitive\.maxUSD/);
});

test("HEY-641: a host file that cannot be read turns the strategy off", () => {
  const said: string[] = [];
  const read = settingsReader({ path: "/host.json", text: () => { throw new Error("no such file"); }, log: (line) => { said.push(line); } });
  assert.equal(read(), undefined);
  assert.deepEqual(said, ["no such file"]);
});
