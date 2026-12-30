import assert from "node:assert/strict";
import { test } from "node:test";

import { shellContext } from "./context.ts";

test("shellContext reads binDir and devTool from the host file, and binDir from ATOMAUT_BIN_DIR first", () => {
  const host = JSON.stringify({ binDir: "/srv/bin", devTool: "/src/agent-org" });
  assert.deepEqual(shellContext({}, "/h", host), { tool: "/h/.atomaut/tool", binDir: "/srv/bin", devTool: "/src/agent-org", home: "/h", orgHost: false });
  assert.equal(shellContext({ ATOMAUT_BIN_DIR: "/mine" }, "/h", host).binDir, "/mine");
  assert.deepEqual(shellContext({}, "/h", "not json"), { tool: "/h/.atomaut/tool", binDir: "/h/.local/bin", devTool: null, home: "/h", orgHost: false });
  assert.equal(shellContext({}, "/h", JSON.stringify({ primary: "p" })).orgHost, true, "a host that declares a project is an org host");
  assert.equal(shellContext({}, "/h", JSON.stringify({ devTool: "relative" })).devTool, null, "a relative devTool is no setting");
});
