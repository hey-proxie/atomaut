/** Test support: what the two `ui-build-fallback` test files share. */
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

/** A tool directory whose `versions/` holds `names`, each declaring a UI build, those in `built` holding one, with `current` naming `current`. */
export function tool(names: readonly string[], built: readonly string[], current: string): string {
  const directory = temporaryDirectory("ui-fallback-");
  for (const name of names) addRelease(join(directory, "versions", name));
  const withBuild = names.filter((each) => built.includes(each));
  for (const name of withBuild) addUiBuild(join(directory, "versions", name), name);
  symlinkSync(join("versions", current), join(directory, "current"), "dir");
  return directory;
}

export function addRelease(folder: string): void {
  mkdirSync(join(folder, "src"), { recursive: true });
  writeFileSync(join(folder, "src", "bin.ts"), "");
  writeFileSync(join(folder, "package.json"), `${JSON.stringify({ name: "atomaut", atomaut: { shipsUiBuild: true } })}\n`);
}

export function addUiBuild(folder: string, title: string): void {
  mkdirSync(join(folder, "ui-build"));
  writeFileSync(join(folder, "ui-build", "index.html"), `<title>${title}</title>\n`);
}
