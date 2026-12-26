// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the doctor over the fake machine; no disk, program or network
import { test } from "node:test";
import assert from "node:assert/strict";
import { knownTreeOf } from "../../../ticket-mode/settings/unknown-settings.ts";
import { dependencies } from "../fake-machine-fixture.ts";
import { hostCheck } from "./host-file-rows.ts";
import { unknownSettingChecks } from "./unknown-setting-rows.ts";

const NAME = "tickets.providers.reviewer.newSetting";
const host = (max: unknown) => JSON.stringify({ clones: { app: "/r/app" }, tickets: { max, providers: { reviewer: { provider: "atomic", newSetting: 1 } } } });
const newer = (keys: readonly string[]) => async () => [{ version: "v9.0.0", settings: knownTreeOf(keys) }];

test("warns when a newer installed version knows the setting, and leaves the host file row passing", async () => {
  const machine = dependencies({ readFile: () => host(2), newerVersions: newer([NAME]) });
  assert.equal(hostCheck(machine).check.ok, true);
  const [row] = await unknownSettingChecks(machine);
  assert.deepEqual([row.name, row.ok, row.warning], [`host setting ${NAME}`, true, true]);
  assert.match(row.detail, /v9\.0\.0/);
});

test("fails a name that no newer installed version knows", async () => {
  const [row] = await unknownSettingChecks(dependencies({ readFile: () => host(2), newerVersions: newer(["tickets.providers.reviewer.provider"]) }));
  assert.deepEqual([row.name, row.ok], [`host setting ${NAME}`, false]);
});

test("a known setting with a wrong value still fails the host file row, and a file with no unknown setting has no row", async () => {
  assert.equal(hostCheck(dependencies({ readFile: () => host("x") })).check.ok, false);
  assert.deepEqual(await unknownSettingChecks(dependencies({ readFile: () => JSON.stringify({ tickets: { max: 2 } }) })), []);
});

test("warns about an unknown setting of a file with a newer format, with no newer version folder left", async () => {
  const text = JSON.stringify({ ...JSON.parse(host(2)), formatVersion: 99 });
  const [row] = await unknownSettingChecks(dependencies({ readFile: () => text, newerVersions: newer([]) }));
  assert.deepEqual([row.name, row.ok, row.warning], [`host setting ${NAME}`, true, true]);
});
