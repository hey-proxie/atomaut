/** HEY-575: the number of faults a run tries is 60, or what the checkout's package.json says */
import assert from "node:assert/strict";
import { test } from "node:test";

import { mostFaultsIn } from "./most-faults.ts";

const BYTE_ORDER_MARK = "\u{FEFF}";

test("HEY-575: with no package.json, and with one that does not name the key, a run tries 60", () => {
  for (const manifest of [null, "{}", "null", '{"atomaut":{}}', '{"atomaut":{"shipsUiBuild":true}}']) assert.equal(mostFaultsIn(manifest), 60, String(manifest));
});

test("HEY-575: a whole number of at least 1 is the limit", () => {
  for (const set of [1, 5, 200]) assert.equal(mostFaultsIn(JSON.stringify({ atomaut: { breakCheckFaults: set } })), set);
});

test("HEY-575: any other value is refused, and the answer names the key and the value", () => {
  for (const set of ["0", "-1", "2.5", '"60"', "null", "true", "[3]", "1e400"]) {
    const answer = mostFaultsIn(`{"atomaut":{"breakCheckFaults":${set}}}`);
    assert.match(String(answer), /^`atomaut\.breakCheckFaults` in the checkout's package\.json is .+, and it must be a whole number of at least 1$/, set);
  }
  assert.equal(mostFaultsIn('{"atomaut":{"breakCheckFaults":0}}'), "`atomaut.breakCheckFaults` in the checkout's package.json is 0, and it must be a whole number of at least 1");
});

test("HEY-575: a package.json that is not JSON sets nothing, and a byte order mark does not hide what one sets", () => {
  for (const manifest of ["", "{", "<<<<<<< HEAD"]) assert.equal(mostFaultsIn(manifest), 60, manifest);
  assert.equal(mostFaultsIn(`${BYTE_ORDER_MARK}{"atomaut":{"breakCheckFaults":5}}`), 5);
});
