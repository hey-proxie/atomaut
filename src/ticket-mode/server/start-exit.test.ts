// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a server on a loopback port the system picks, and errors this test emits itself
/** HEY-123: only a failure to listen, or a host file the settings refuse, is a refused start; what happens to a server after it listens is a crash, which its service manager restarts. */
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { after, test } from "node:test";
import { PluginActivationRefusal } from "../../plugins/code-host-slot.ts";
import { TicketSettingsRefusal } from "../settings/settings-refusal.ts";
import { onListenFailure, startExitCode } from "./start-exit.ts";

test("a host file the settings refuse exits 2, and any other error that stops a start exits 1", () => {
  assert.equal(startExitCode(new TicketSettingsRefusal("clones", "is missing")), 2);
  assert.equal(startExitCode(new Error("herdr is not up")), 1);
});

test("an error before the server listens is a failed listen", () => {
  const server = createServer();
  const failures: string[] = [];
  onListenFailure(server, (error) => { failures.push(error.message); });
  server.emit("error", new Error("listen EADDRINUSE"));
  assert.deepEqual(failures, ["listen EADDRINUSE"]);
});

test("an error after the server listens is not a failed listen: it is left unhandled, as a crash is", async () => {
  const server = createServer();
  const failures: string[] = [];
  onListenFailure(server, (error) => { failures.push(error.message); });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  after(() => server.close());
  assert.throws(() => server.emit("error", new Error("accept EMFILE")), /accept EMFILE/);
  assert.deepEqual(failures, []);
});

test("HEY-180: a plugin refusal that a restart cannot mend exits 2, and one that it may mend exits 1", () => {
  assert.equal(startExitCode(new PluginActivationRefusal("no key", { final: true })), 2);
  assert.equal(startExitCode(new PluginActivationRefusal("keychain locked")), 1);
  const notRefusal = Object.assign(new Error("not a refusal of the activation"), { final: true });
  assert.equal(startExitCode(notRefusal), 1);
});
