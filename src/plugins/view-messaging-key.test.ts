// no-token: none -- pure: a key and a place as data
import { test } from "node:test";
import assert from "node:assert/strict";
import { HOST_MESSAGING, messagingKeyAt, PROJECT_MESSAGING } from "./view.ts";

test("HEY-176: a messaging key is named at the place the host reads it", () => {
  assert.equal(messagingKeyAt("messaging.sttUrl", HOST_MESSAGING), "tickets.messaging.sttUrl");
  assert.equal(messagingKeyAt("messaging.sttUrl", PROJECT_MESSAGING), "messaging.sttUrl", "a project host reads it where the manifest says");
});

test("HEY-176: a key that is not a messaging key is left as it is", () => {
  assert.equal(messagingKeyAt("tickets.providers.tracker.key", HOST_MESSAGING), "tickets.providers.tracker.key");
  assert.equal(messagingKeyAt("messagingExtra.x", HOST_MESSAGING), "messagingExtra.x");
});
