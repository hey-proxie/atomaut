// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `gh` is a script of the test's own, first on the listener's PATH
/** HEY-287: the listener over a fake `gh event listen`: what it is run with, attach, events, its end, a refusal and stop. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../../src/lib/temporary-fixture.ts";
import { listenToPull } from "./event-listen.ts";
import type { ListenedChild, ReadyCheck } from "./event-listen.types.ts";

const URL = "https://github.com/hey-proxie/atomaut/pull/7";
const ATTACHED = 'echo "Listening for events." >&2\necho "Changes made before this point are not reported; read the current state now." >&2';
const event = (kind: string): string => `echo '{"type":"com.github.pull_request.${kind}.v1","data":{"api_url":"x"}}'`;

/** A listener over a `gh` that runs `script`, and everything it was told, in order. */
function listening(script: string) {
  const folder = temporaryDirectory("event-listen-");
  writeFileSync(join(folder, "gh"), `#!/bin/sh\n${script}\n`);
  chmodSync(join(folder, "gh"), 0o755);
  const told: string[] = [];
  const counted: (readonly string[])[] = [];
  const stop = listenToPull(URL, { attached: () => void told.push("attached"), changed: (what) => void told.push(what), failed: (reason) => void told.push(`failed: ${reason}`) },
    { env: { PATH: `${folder}:${process.env.PATH}` }, stateDir: folder, count: (arguments_) => void counted.push(arguments_) });
  return { folder, told, counted, stop };
}

/** Waits, up to 10 s, until `isDone` holds. */
async function until(isDone: ReadyCheck): Promise<void> {
  for (let turn = 0; turn < 1000 && !isDone(); turn += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(isDone(), true, "the fake gh was not heard in time");
}

test("HEY-287: the listener follows the five kinds, says when it is attached, tells a state change from the rest, and fails when gh ends", async () => {
  // eslint-disable-next-line unicorn/prefer-string-raw -- the doubled backslash is the shell escape the fake gh script needs, and String.raw would double it again
  const heard = listening([`printf '%s\\n' "$@" > "$(dirname "$0")/args"`, `env | grep '^A11Y_GH_' | sort > "$(dirname "$0")/env"`, ATTACHED, "sleep 0.2",
    event("review.submitted"), event("state.changed"), "echo not-json", event("head.changed"), "sleep 0.2", 'echo "the subscription ended because access to the resource was revoked" >&2', "exit 1"].join("\n"));
  await until(() => heard.told.some((said) => said.startsWith("failed")));
  assert.deepEqual(heard.told, ["attached", "pull", "state", "pull", "failed: the subscription ended because access to the resource was revoked"]);
  const kinds = ["review.submitted", "state.changed", "head.changed", "merge_conflict", "check_suite.status.changed"].map((kind) => `com.github.pull_request.${kind}.v1`);
  assert.deepEqual(readFileSync(join(heard.folder, "args"), "utf8").trimEnd().split("\n"), ["event", "listen", "--resource", URL, "--follow", "--event", kinds.join(",")]);
  assert.deepEqual(readFileSync(join(heard.folder, "env"), "utf8").trimEnd().split("\n"), [`A11Y_GH_PACE_DIR=${heard.folder}/gh-listen-pace`, "A11Y_GH_PACE_INFLIGHT=32", "A11Y_GH_QUEUE=off"],
    "the identity wrapper holds no output back and spends no other call's slot");
  assert.equal(heard.counted.length, 1);
});

test("HEY-287: a refusal is told by gh's first error line, with nothing attached", async () => {
  const refusal = "event subscriptions are in preview and not enabled for this account: HTTP 403";
  const heard = listening(`echo "${refusal}" >&2\necho "To join the preview waitlist, see: x" >&2\nexit 1`);
  await until(() => heard.told.length > 0);
  assert.deepEqual(heard.told, [`failed: ${refusal}`]);
});

test("HEY-287: a gh that ends without a word is told by its status", async () => {
  const heard = listening("exit 3");
  await until(() => heard.told.length > 0);
  assert.deepEqual(heard.told, ["failed: gh event listen ended with status 3"]);
});

test("HEY-287: stop ends the process, and nothing more is told", async () => {
  const heard = listening([`trap 'echo stopped > "$(dirname "$0")/stopped"; exit 0' TERM`, ATTACHED, "while :; do sleep 0.05; done"].join("\n"));
  await until(() => heard.told.length > 0);
  heard.stop();
  await until(() => existsSync(join(heard.folder, "stopped")));
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.deepEqual(heard.told, ["attached"]);
});

test("HEY-287: a gh that could not be given pipes is told as failed, and nothing is thrown", async () => {
  const child = new EventEmitter();
  const told: string[] = [];
  listenToPull(URL, { attached: () => undefined, changed: () => undefined, failed: (reason) => void told.push(reason) },
    { env: {}, stateDir: "/nowhere", count: () => undefined, spawn: () => Object.assign(child, { kill: () => undefined }) as unknown as ListenedChild });
  child.emit("error", new Error("spawn EMFILE"));
  assert.deepEqual(told, ["spawn EMFILE"]);
});
