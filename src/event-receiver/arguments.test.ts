import assert from "node:assert/strict";
import { test } from "node:test";

import { parseArguments } from "./arguments.ts";

test("parseArgs takes the three flags in both spellings and has no way to name an address", () => {
  const ok = parseArguments(["--port", "8080", "--secret-file=/a/secret", "--queue", "/a/queue"]);
  assert.deepEqual(ok, { port: 8080, secretFile: "/a/secret", queue: "/a/queue" });
  for (const bad of [["--host", "0.0.0.0"], ["--host=0.0.0.0"], ["--address=0.0.0.0"], ["--bind", "::"]]) {
    assert.throws(() => parseArguments([...bad, "--port=1", "--secret-file=/a", "--queue=/b"]), /unknown argument/);
  }
  assert.throws(() => parseArguments(["--port=1", "--secret-file=rel", "--queue=/b"]), /absolute/);
  assert.throws(() => parseArguments(["--port=1", "--queue=/b"]), /--secret-file is required/);
  assert.throws(() => parseArguments(["--port=99999", "--secret-file=/a", "--queue=/b"]), /not a port/);
});
