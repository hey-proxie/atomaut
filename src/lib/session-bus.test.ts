// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a pure function over made-up environments
/** HEY-294: the real session bus is given back only to an environment that had it switched off */
import assert from "node:assert/strict";
import { test } from "node:test";
import { NO_SESSION_BUS, SESSION_BUS_ENV, withSessionBus } from "./session-bus.ts";

test("HEY-294: a switched-off bus is given back from the runtime directory, and any other environment is left as it is", () => {
  const off = { [SESSION_BUS_ENV]: NO_SESSION_BUS, XDG_RUNTIME_DIR: "/run/user/7", A: "1" };
  assert.deepEqual(withSessionBus(off), { [SESSION_BUS_ENV]: "unix:path=/run/user/7/bus", XDG_RUNTIME_DIR: "/run/user/7", A: "1" });
  const own = { [SESSION_BUS_ENV]: "unix:path=/elsewhere", XDG_RUNTIME_DIR: "/run/user/7" };
  assert.deepEqual(withSessionBus(own), own);
  assert.deepEqual(withSessionBus({ [SESSION_BUS_ENV]: NO_SESSION_BUS }), { [SESSION_BUS_ENV]: NO_SESSION_BUS });
});
