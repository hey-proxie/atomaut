// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the listener is started with a throwaway home; nothing reaches the network or `gh`.
/** The listener says which atomaut version it loaded, which only a real start of it shows. FIRST: the import of `PROJECT_ROOT` makes the tool a project, which the listener resolves at import. */
import { PROJECT_ROOT } from "./packaging/host-units-project.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { runNodeScript } from "./install/update/release-world-real.ts";

test("#3443: the listener's journal opens with the atomaut version it loaded, and a project with no `messaging` key still prints its OFF line after it", () => {
  const listener = fileURLToPath(new URL("./messaging/listen.ts", import.meta.url));
  const ran = runNodeScript(listener, { cwd: PROJECT_ROOT, env: { ...process.env, HOME: realpathSync(tmpdir()) } });
  assert.equal(ran.status, 0, `${ran.stdout}${ran.stderr}`);
  const [first, second] = ran.stdout.split("\n", 2);
  assert.match(first, /^atomaut (v\d+\.\d+\.\d+|\(at no release tag: \w+\)|\(version unreadable: .+\))$/, "the version is the first line");
  assert.match(second, /^messaging: OFF/, "POSITIVE CONTROL: the listener ran to its own first line after it, so the version line did not replace anything");
});
