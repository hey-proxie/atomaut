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
  const distribution = join(root, `dist-${label}`);
  mkdirSync(join(distribution, "_astro"), { recursive: true });
  mkdirSync(join(distribution, "settings"), { recursive: true });
  writeFileSync(join(distribution, "index.html"), `<title>${label}</title>\n`);
  writeFileSync(join(distribution, "settings", "index.html"), "<title>settings</title>\n");
  writeFileSync(join(distribution, "_astro", "b.123.js"), "export const b = 1;\n");
  writeFileSync(join(distribution, "_astro", "a.456.css"), "a { color: red }\n");
  return distribution;
}
