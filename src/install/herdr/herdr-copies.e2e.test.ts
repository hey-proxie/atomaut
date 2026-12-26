// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `du` runs over a temporary folder
/** HEY-87: the real `du`, over folders this file makes. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { readHerdrCopies, realHerdrCopiesDependencies } from "./herdr-copies.ts";
import type { GenerationOptions, HerdrCopies, HerdrCopiesDependencies } from "./herdr-copies.types.ts";

const PLUGIN = "devswha.ovis";
const MIB = 1024 ** 2;

/**
 * A herdr configuration folder. Its `generation` makes the installation `<plugin>/<generation>` as herdr 0.9.5 does, with a `checkout/` and, unless `inUse` is false, an `.in-use` lease file, and returns
 * the checkout. Its `read` runs `readHerdrCopies` with a `plugins.json` that lists each of `roots`, through `dependencies`.
 */
function herdrConfig() {
  const config = temporaryDirectory("herdr-copies-");
  const installations = join(config, "plugins", "github-installations");
  return {
    config,
    installations,
    generation(generation: string, { inUse = true, plugin = PLUGIN }: GenerationOptions = {}): string {
      const folder = join(installations, plugin, generation);
      mkdirSync(join(folder, "checkout"), { recursive: true });
      writeFileSync(join(folder, "checkout", "herdr-plugin.toml"), "id = 'x'\n");
      if (inUse) writeFileSync(join(folder, ".in-use"), "");
      return join(folder, "checkout");
    },
    read(roots: readonly string[], dependencies?: HerdrCopiesDependencies): HerdrCopies | null {
      return readHerdrCopies(config, JSON.stringify(roots.map((plugin_root) => ({ plugin_id: PLUGIN, plugin_root }))), dependencies);
    },
  };
}

test("HEY-87: the real disk usage keeps the size of a folder it could not read in full, and gives null when it names no size", () => {
  const herdr = herdrConfig();
  const current = herdr.generation("100-0");
  const first = herdr.generation("200-0");
  writeFileSync(join(first, "big"), Buffer.alloc(2 * MIB));
  const copies = herdr.read([current]);
  assert.equal(copies?.left.length, 1);
  assert.ok((copies?.bytes ?? 0) >= 2 * MIB, `du counted ${copies?.bytes}`);
  const locked = join(first, "locked");
  mkdirSync(locked);
  writeFileSync(join(locked, "inside"), Buffer.alloc(MIB));
  chmodSync(locked, 0o000);
  const partial = realHerdrCopiesDependencies.usage([first]);
  chmodSync(locked, 0o700);
  const reading = process.getuid?.() === 0 ? "root reads it all" : "partial";
  assert.ok((partial ?? 0) >= 2 * MIB, `${reading}: du counted ${partial}`);
  assert.equal(realHerdrCopiesDependencies.usage([join(herdr.config, "no-such-folder")]), null);
  assert.equal(realHerdrCopiesDependencies.usage([]), 0);
});
