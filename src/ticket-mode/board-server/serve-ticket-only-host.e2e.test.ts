// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every child runs `ticket:serve` against a fake herdr on PATH and a key file; nothing reaches GitHub, Linear or the real herdr
/** `ticket:serve` on ticket-only hosts, as a process: which hosts it starts on and which it refuses. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { serveFreshHost, STACK, WRITER_HOST } from "./serve-ticket-only-host.test.support.ts";

test("ticket:serve starts on a host file with only clones and tickets, and no tickets.reviewer", async () => {
  const outcome = await serveFreshHost("serve-ticket-only-");
  assert.equal(outcome.started, true, outcome.stderr);
  assert.doesNotMatch(outcome.stderr, STACK);
  assert.doesNotMatch(outcome.stderr, /ProjectDeclarationRefusal/);
});

test("A11-159: the board runs on the tracker plugin: a tracker block that names a fake, a key the plugin cannot read and a key of a shape the plugin does not know each refuse the start, naming the plugin", async () => {
  const fake = await serveFreshHost("serve-fake-tracker-", { providers: { tracker: { provider: "fake-tracker" } } });
  assert.equal(fake.started, false);
  assert.equal(fake.code, 2, "HEY-180: a plugin with no code to run on a host is final, so the service manager does not restart it");
  assert.match(fake.stderr, /ticket:serve: the tracker is fake-tracker, which has no code to run on a host: name a bundled tracker plugin in tickets\.providers\.tracker/);
  const unreadable = await serveFreshHost("serve-no-key-", { linearKey: { path: "/nonexistent/linear.key" } });
  assert.equal(unreadable.started, false);
  assert.equal(unreadable.code, 2, "HEY-180: a key file that does not exist is final");
  assert.match(unreadable.stderr, /ticket:serve: the tracker plugin linear was refused: ticket mode: the Linear key file \/nonexistent\/linear\.key cannot be read/);
  const relative = await serveFreshHost("serve-bad-key-", { providers: { tracker: { provider: "linear", key: "file" } }, linearKey: undefined });
  assert.equal(relative.started, false);
  assert.equal(relative.code, 2);
  assert.match(relative.stderr, /the tracker plugin linear was refused: tickets\.providers\.tracker\.key must be \{ "keychain": "<service>" \} or \{ "path": "\/abs\/file" \}/);
});

test("A11-94: ticket:serve starts on a ticket-only host that names tickets.writer, and no project is needed for the writer", async () => {
  const outcome = await serveFreshHost("serve-ticket-writer-start-", WRITER_HOST);
  assert.equal(outcome.started, true, outcome.stderr);
  assert.doesNotMatch(outcome.stderr, STACK);
  assert.doesNotMatch(outcome.stderr, /ProjectDeclarationRefusal/);
});
