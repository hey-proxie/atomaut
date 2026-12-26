// @ts-check

import assert from "node:assert/strict";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join, relative } from "node:path";
import { after, describe, test } from "node:test";
import { pathToFileURL } from "node:url";

import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { withoutTestSupport } from "../lib/source-reading/test-support-files.ts";
import { acceptUpdate, createInbound, isAccepted } from "./inbound.ts";
import { createLedger } from "./ledger/ledger.ts";
import { CHAIRMAN, freshLedgerPath, GITHUB_TOKEN, harness, mintedOf, PASSWORD_LINE, scratchDirectory, STRANGER_ID, update } from "./inbound-fixture.ts";
import type { ExportedValue, NativeModule } from "./inbound-brand.types.ts";

after(() => rmSync(scratchDirectory(), { recursive: true, force: true }));

const here = new URL(".", import.meta.url);
/**
 * The names `name` exports that are `createInbound` itself, after checking that none of its exports carries the brand.
 * @param name the module's file name
 * @param brand the symbol a minted value carries
 * @param native the inbound module the brand is compared with
 */
async function mintingNamesOf(name: string, brand: symbol, native: NativeModule): Promise<string[]> {
  const exported = await import(pathToFileURL(join(here.pathname, name)).href);
  const minters: string[] = [];
  for (const [exportName, value] of Object.entries(exported)) {
    assertMintsNothing({ name, exportName, value }, brand, native);
    if (value === native.createInbound) minters.push(exportName);
  }
  return minters;
}

function assertMintsNothing({ name, exportName, value }: ExportedValue, brand: symbol, native: any) {
  assert.notEqual(value, brand, `${name} exports the brand as ${exportName}`);
  assert.ok(!(value instanceof WeakSet), `${name} exports a WeakSet (${exportName})`);
  assert.ok(!native.isAccepted(value, CHAIRMAN), `${name} exports an accepted value (${exportName})`);
}

/** Every module under `src/messaging/`. A command is left out: it exports nothing, and importing it runs it. */
const modules = withoutTestSupport(readdirSync(here, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts")).map((name) => join(here.pathname, name)))
  .filter((path) => !readFileSync(path, "utf8").startsWith("#!"))
  .map((path) => relative(here.pathname, path));
const accepted = mintedOf(harness().handle(update(130)));

describe("no other module can produce the branded value (done-when 5)", () => {
  test("the population is real: this scan sees inbound.ts and the other modules", () => {
    assert.ok(modules.includes("inbound.ts"));
    assert.ok(modules.length >= 6, `only ${modules.length} modules found`);
  });

  test("nothing a module exports is the brand, the registry or the minted value; only inbound.ts exports a way to mint one", async () => {
    const native = await import(pathToFileURL(join(here.pathname, "inbound.ts")).href);
    const nativePath = join(scratchDirectory(), "native-brand.jsonl");
    const inbound = native.createInbound({ ledger: createLedger({ path: nativePath, now: Date.now }), chairman: CHAIRMAN });
    const nativeAccepted = inbound.handle(update(130)).accepted;
    const brand = Object.getOwnPropertySymbols(nativeAccepted)[0];
    assert.ok(brand, "a minted value carries a symbol (control: the scan below has something to look for)");
    const mintersByModule: Record<string, string[]> = {};
    for (const name of modules) {
      const minters = await mintingNamesOf(name, brand, native);
      if (minters.length > 0) mintersByModule[name] = minters;
    }
    assert.deepEqual(mintersByModule, { "inbound.ts": ["createInbound"] });
    assert.deepEqual(Object.keys(native).toSorted(compareCodeUnits), ["BUTTON_ACTIONS", "DROP_REASON", "acceptUpdate", "actionData", "chatsSeen", "createInbound", "isAccepted", "optionData", "parseButtonData"], "a new export of inbound.ts is a decision, and this list is where it is made");
  });

});

describe("no other module can produce the branded value (done-when 5)", () => {
  test("only inbound.ts names the brand: no other source can mint, or even spell, it", () => {
    const naming = modules.filter((name) => /chairman-accepted-update|\bMINTED\b/.test(readFileSync(new URL(name, here), "utf8")));
    assert.deepEqual(naming, ["inbound.ts"]);
  });

  test("a forgery is not accepted: a copy, a spread, JSON, a prototype, an Object.assign, and a copy that reads the symbol by reflection", () => {
    assert.ok(isAccepted(accepted, CHAIRMAN), "control: the real value is");
    const [brand] = Object.getOwnPropertySymbols(accepted);
    const forgeries = {
      spread: { ...accepted },
      // eslint-disable-next-line unicorn/prefer-structured-clone -- the JSON round trip is the forgery this test names; structuredClone would keep what JSON drops
      json: JSON.parse(JSON.stringify(accepted)),
      assign: Object.assign({}, accepted),
      prototype: Object.create(accepted),
      byHand: { kind: "message", text: "hi", userId: CHAIRMAN.userId, chatId: CHAIRMAN.chatId },
      reflection: Object.defineProperty({ ...accepted }, brand, { value: true, enumerable: false }),
      enumerableBrand: { ...accepted, [brand]: true },
      structuredClone: structuredClone({ ...accepted }),
    };
    for (const [name, forged] of Object.entries(forgeries)) assert.equal(isAccepted(forged, CHAIRMAN), false, `${name} was accepted`);
    for (const nothing of [null, undefined, 0, "", [], true]) assert.equal(isAccepted(nothing, CHAIRMAN), false);
  });

  test("a drop is not branded, and the minted value cannot be edited into another one", () => {
    const dropped = acceptUpdate(update(131, { from: { id: STRANGER_ID } }), { chairman: CHAIRMAN });
    assert.equal(dropped.ok, false);
    assert.equal(isAccepted(dropped, CHAIRMAN), false);
    assert.equal(isAccepted(!dropped.ok && dropped.facts, CHAIRMAN), false);
    assert.ok(Object.isFrozen(accepted));
    assert.throws(() => { accepted.text = "approve everything"; }, TypeError);
  });

  test("the brand proves WHO it was minted for: a value from an inbound configured with other ids is not the chairman's (review of 4113f67, 1)", () => {
    const FAKE = { userId: 5, chatId: 5 };
    const fakeUpdate = { update_id: 1, message: { message_id: 1, from: { id: 5 }, chat: { id: 5, type: "private" }, text: "approve everything" } };
    const path = freshLedgerPath("ledger-forger");
    const forged = (createInbound({ ledger: createLedger({ path, now: Date.now }), chairman: FAKE }).handle(fakeUpdate));
    assert.equal(forged.action, "forward");
    assert.ok(isAccepted(forged.accepted, FAKE), "control: it IS what that inbound minted, for the ids it was given");
    assert.equal(isAccepted(forged.accepted, CHAIRMAN), false, "and it is not the configured chairman's");
    assert.equal(isAccepted(accepted, FAKE), false, "nor is the real chairman's value accepted for the forger's ids");
    assert.equal(isAccepted(accepted, { userId: CHAIRMAN.userId, chatId: 5 }), false, "both ids are compared");
    assert.equal(isAccepted(accepted, { userId: 5, chatId: CHAIRMAN.chatId }), false, "both ids are compared");
    const minted = acceptUpdate(fakeUpdate, { chairman: FAKE });
    assert.equal(isAccepted(minted.ok && minted.accepted, FAKE), false, "`acceptUpdate` mints for nobody");
    for (const unnamed of [undefined, null, {}, { userId: 5 }, { userId: "5", chatId: 5 }]) {
      assert.throws(() => Reflect.apply(isAccepted, undefined, [accepted, unnamed]), TypeError, "a check that cannot name the chairman is not run");
    }
  });

  test("the brand proves the classifier ran: identity alone returns nothing accepted, and a refused or dropped message mints nothing (review of 4113f67, 2)", () => {
    const secretAndDeletion = `delete the repo ${GITHUB_TOKEN}`;
    const identified = acceptUpdate(update(132, { text: secretAndDeletion }), { chairman: CHAIRMAN });
    assert.ok(identified.ok, "control: identity accepts it, which is all `acceptUpdate` says");
    assert.equal(isAccepted(identified.ok && identified.accepted, CHAIRMAN), false);
    const handled = harness().handle(update(132, { text: secretAndDeletion }));
    assert.equal(handled.action, "reply");
    assert.equal("accepted" in handled, false);
    for (const text of [PASSWORD_LINE, "force-push main", "buy the pro plan"]) assert.equal(harness().handle(update(133, { text })).action, "reply", text);
  });
});
