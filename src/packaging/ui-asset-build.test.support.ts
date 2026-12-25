/**
 * Test support: a built board UI, as the packing tests read it.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A build as `astro build` leaves it.
 * @param root the folder the build is written under
 * @param label names the build's folder (`dist-<label>`), so two builds under one root differ
 */
export function builtUi(root: string, label = "one"): string {
  const dist = join(root, `dist-${label}`);
  mkdirSync(join(dist, "_astro"), { recursive: true });
  mkdirSync(join(dist, "settings"), { recursive: true });
  writeFileSync(join(dist, "index.html"), `<title>${label}</title>\n`);
  writeFileSync(join(dist, "settings", "index.html"), "<title>settings</title>\n");
  writeFileSync(join(dist, "_astro", "b.123.js"), "export const b = 1;\n");
  writeFileSync(join(dist, "_astro", "a.456.css"), "a { color: red }\n");
  return dist;
}
