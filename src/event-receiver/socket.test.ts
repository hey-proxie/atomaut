import assert from "node:assert/strict";
import { test } from "node:test";

import { handedSocket, refuseForeignSocket } from "./socket.ts";

test("HEY-414: more than one handed socket, and one on another address or port, are refused by name", () => {
  assert.throws(() => handedSocket({ LISTEN_PID: "42", LISTEN_FDS: "2" }, 42), /LISTEN_FDS is 2/);
  assert.throws(() => refuseForeignSocket({ address: "0.0.0.0", family: "IPv4", port: 8787 }, 8787), /listens on 0\.0\.0\.0:8787, not 127\.0\.0\.1:8787/);
  assert.throws(() => refuseForeignSocket({ address: "127.0.0.1", family: "IPv4", port: 9000 }, 8787), /listens on 127\.0\.0\.1:9000/);
  assert.throws(() => refuseForeignSocket("/run/some.sock", 8787), /some\.sock/);
  assert.doesNotThrow(() => refuseForeignSocket({ address: "127.0.0.1", family: "IPv4", port: 8787 }, 8787));
});
