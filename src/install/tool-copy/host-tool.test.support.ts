/** library: a home with an installed version and an old checkout, on a disk of the test's own. */
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

/** A home whose installed version is v0.468.3, beside an old checkout at v0.277.0 and a second name for the tool's folder. */
export function installedHome() {
  const home = temporaryDirectory("host-tool-");
  const version = toolFolder(join(home, ".atomaut", "tool", "versions", "v0.468.3"), "0.468.3");
  const link = join(home, ".atomaut", "tool", "current");
  symlinkSync(version, link);
  symlinkSync(join(home, ".atomaut"), join(home, ".agent-org"));
  const checkout = toolFolder(join(home, "repos", "agent-org"), "0.277.0");
  return { home, version, link, checkout, linkedHome: join(home, ".agent-org", "tool", "current") };
}

/** A folder holding the tool at `version`, at `root`. */
export function toolFolder(root: string, version: string): string {
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "bin.ts"), "");
  writeFileSync(join(root, "package.json"), JSON.stringify({ version }));
  return root;
}
