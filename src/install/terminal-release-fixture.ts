/**
 * No token: files in a temporary directory. A herdr web ui plugin root as its installer leaves it (HEY-78), which the terminal release, service, pair and update tests share.
 * @module
 */
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** The files a release holds, each with what it is written as. */
const FILES = ["ovis-server", "dist/index.html", "bin/ovis-launcher", "bin/ovis-pty-sidecar"];

/** Writes the release `name` under `root`'s `releases/` and points `bin` at it, as the plugin's installer does. @returns the release's folder */
export function addRelease(root: string, name: string): string {
  const server = join(root, ".ovis", "server");
  const release = join(server, "releases", name);
  for (const file of FILES) {
    mkdirSync(dirname(join(release, file)), { recursive: true });
    writeFileSync(join(release, file), `${name} ${file}`, { mode: 0o755 });
  }
  rmSync(join(server, "bin"), { force: true });
  symlinkSync(join("releases", name), join(server, "bin"));
  return release;
}

/** The real path of `path` in a stand-in for a plugin's files, where `bin` is a link to one release under `releases/`. */
export const releaseLink = (path: string): string => path.replace(/\/server\/bin$/, "/server/releases/0.5.16-aaaa");
