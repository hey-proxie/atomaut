/**
 * no-token: none -- a pure function of the environment and the home it is given
 *
 * Where Playwright keeps its browsers (HEY-111). It is here, not in `install/chromium.ts`, because `test-host.ts` needs it and may import nothing that
 * reaches `project-config.ts`, which `install/chromium.ts` does through `install/paths.ts`.
 */
import { join } from "node:path";

/** Where Playwright keeps its browsers: `PLAYWRIGHT_BROWSERS_PATH` of `env` when it names a folder, else its default for `platform` under `home`. PURE. */
export function browsersPath(env: Readonly<Record<string, string | undefined>>, home: string, platform: NodeJS.Platform): string {
  const named = env.PLAYWRIGHT_BROWSERS_PATH;
  if (named !== undefined && named !== "" && named !== "0") return named;
  return platform === "darwin" ? join(home, "Library", "Caches", "ms-playwright") : join(home, ".cache", "ms-playwright");
}
