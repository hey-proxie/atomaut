// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the key is read through injected seams; no Keychain or file is touched
import { test } from "node:test";
import assert from "node:assert/strict";
import { attempt } from "../../src/lib/attempt.ts";
import { keyOf } from "./checks.ts";
import { fakePluginDependencies } from "../../src/plugins/fakes/dependencies.ts";
import { isFinalRefusal } from "../../src/plugins/final-refusal.ts";
import type { ValueReader } from "./key.test.types.ts";
import { DEFAULT_KEYCHAIN_SERVICE, describeSource, keySource, placeOf, readLinearKey } from "./key.ts";

const statused = (status: number | undefined, stderr = "security: SecKeychainSearchCopyNext\nsecond line") => Object.assign(new Error("Command failed"), { status, stderr });
const coded = (code: string) => Object.assign(new Error(code), { code });
const keychain = (error: unknown) => refusalOf(() => readLinearKey({ keychain: "svc" }, () => { throw error; }));
const through = (status: number) => refusalOf(() => keyOf({ keychain: "svc" }, fakePluginDependencies({ exec: () => ({ status, stdout: "", stderr: "denied" }) })));
const refusalOf = (read: ValueReader): Error => {
  const outcome = attempt(read);
  assert.ok(!outcome.ok && Error.isError(outcome.error), "it refuses");
  return outcome.error;
};

test("an absent key setting is the Keychain's default service, and a service or an absolute path is read as it is", () => {
  assert.deepEqual(keySource(undefined), { keychain: DEFAULT_KEYCHAIN_SERVICE });
  assert.equal(DEFAULT_KEYCHAIN_SERVICE, "agent-org-linear");
  assert.deepEqual(keySource({ keychain: "other-service" }), { keychain: "other-service" });
  assert.deepEqual(keySource({ path: "/home/me/.config/linear.key" }), { path: "/home/me/.config/linear.key" });
});

test("a key setting of any other shape is refused by name, at start: both a service and a path, no service, a relative path, a bare string", () => {
  assert.throws(() => keySource({ keychain: "x", path: "/y" }), /^Error: tickets\.providers\.tracker\.key must be \{ "keychain": "<service>" \} or \{ "path": "\/abs\/file" \}$/);
  assert.throws(() => keySource({ keychain: "" }), /tickets\.providers\.tracker\.key must be \{ "keychain": "<service>" \} or \{ "path": "\/abs\/file" \}/);
  assert.throws(() => keySource("file"), /tickets\.providers\.tracker\.key must be \{ "keychain"/);
  assert.throws(() => keySource({ path: "rel" }), /tickets\.providers\.tracker\.key\.path must be an absolute path, such as "\/home\/me\/\.config\/linear\.key", not "rel"/);
  assert.throws(() => keySource({}), /tickets\.providers\.tracker\.key\.path must be an absolute path/, "an object naming neither is read as a file with no path");
  assert.throws(() => keySource({ path: "rel" }, "tickets.linearKey"), /tickets\.linearKey\.path must be an absolute path/, "the refusal names the key it was read from");
});

test("the key comes from the Keychain service or the file the host file names, and an empty one is refused", () => {
  const calls: string[][] = [];
  assert.equal(readLinearKey({ keychain: "agent-org-linear" }, (arguments_) => { calls.push(arguments_); return "lin_api_x\n"; }), "lin_api_x");
  assert.deepEqual(calls, [["find-generic-password", "-s", "agent-org-linear", "-w"]]);
  assert.equal(readLinearKey({ path: "/k" }, () => { throw new Error("not used"); }, () => " lin_api_y \n"), "lin_api_y");
  assert.throws(() => readLinearKey({ keychain: "s" }, () => "\n"), /is empty/);
  assert.throws(() => readLinearKey({ keychain: "agent-org-linear" }, () => { throw statused(44); }),
    /no Linear key in the Keychain under agent-org-linear\. Store one with: security add-generic-password/);
  assert.throws(() => readLinearKey({ path: "/nope" }, () => "", () => { throw coded("ENOENT"); }), /cannot be read/);
});

test("a source is described in the words of a row (doctor) and of a sentence (onboard)", () => {
  assert.equal(describeSource({ keychain: "agent-org-linear" }), "Keychain service agent-org-linear");
  assert.equal(describeSource({ path: "/k/linear.key" }), "/k/linear.key");
  assert.equal(placeOf({ keychain: "agent-org-linear" }), "the Keychain service agent-org-linear");
  assert.equal(placeOf({ path: "/k/linear.key" }), "the file /k/linear.key");
});

test("HEY-180: only a missing Keychain item (security status 44) is a final refusal; a locked Keychain, any other status and a throw with no status are read again at the next start", () => {
  const missing = keychain(statused(44));
  assert.equal(isFinalRefusal(missing), true);
  const locked = (status: number) => keychain(statused(status, "User interaction is not allowed.\nmore"));
  for (const status of [36, 51, 1]) assert.equal(isFinalRefusal(locked(status)), false, `status ${status}`);
  assert.equal(locked(36).message, "ticket mode: the Keychain could not be read for svc (security exited 36: User interaction is not allowed.); a locked Keychain is read again at the next start");
  const unknown = keychain(new Error("spawn security ENOENT"));
  assert.equal(isFinalRefusal(unknown), false);
  assert.match(unknown.message, /security exited with no status: spawn security ENOENT\)/);
});

test("HEY-180: a key file that is missing, forbidden or a directory is final; another read error is read again at the next start", () => {
  const file = (code: string) => refusalOf(() => readLinearKey({ path: "/k" }, () => "", () => { throw coded(code); }));
  for (const code of ["ENOENT", "EACCES", "EISDIR"]) assert.equal(isFinalRefusal(file(code)), true, code);
  const transient = file("EIO");
  assert.equal(isFinalRefusal(transient), false);
  assert.equal(transient.message, "ticket mode: the Linear key file /k cannot be read (EIO); it is read again at the next start");
  assert.equal(isFinalRefusal(refusalOf(() => readLinearKey({ path: "/k" }, () => "", () => { throw new Error("odd"); }))), false);
});

test("HEY-180: an empty key and a key setting of the wrong shape are final: only a change to the host file or the machine mends them", () => {
  assert.equal(isFinalRefusal(refusalOf(() => readLinearKey({ keychain: "s" }, () => "\n"))), true);
  assert.equal(isFinalRefusal(refusalOf(() => keySource("file"))), true);
  assert.equal(isFinalRefusal(refusalOf(() => keySource({ path: "rel" }))), true);
});

test("HEY-180: keyOf carries the status of a failed `security`, so the refusal can tell a missing item from a locked Keychain", () => {
  assert.equal(isFinalRefusal(through(44)), true);
  assert.equal(isFinalRefusal(through(36)), false);
  assert.match(through(36).message, /security exited 36: denied/);
});
