/** What `gh-author-fallback.test.ts` and `gh-author-fallback.e2e.test.ts` both use. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { renderWrapper } from "../../../plugins/github/wrapper.ts";
import { parseHostConfig } from "../../host/host-config.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { wrapperInputsOf } from "../../plugins/handed-to-plugins/host-place.ts";
import { SUPPORTED_SCHEMA } from "../../project/project-config.ts";

export const HOST = {
  schema: SUPPORTED_SCHEMA, home: "/home/h", binDir: "/home/h/bin", primary: "p", projects: [{ id: "p", checkout: "/home/h/p" }],
  gh: { workers: "/home/h/workers", leads: "/home/h/leads", leadsHeader: [], leadsWorkspaces: [] },
};

export const parse = (extra: Record<string, unknown>) => parseHostConfig(JSON.stringify({ ...HOST, ...extra }), "host.json");

export const LEAF = fileURLToPath(new URL("../../../plugins/github/author-flag.ts", import.meta.url));

/**
 * The wrapper as the GitHub plugin renders it for a host.
 * @param host the parsed host config the wrapper is rendered for
 */
export const renderedFor = (host: ReturnType<typeof parseHostConfig>) => renderWrapper(wrapperInputsOf(host)) as string;

export const WORKERS_APP = { mode: "github-apps", appId: "id-workers", keyPath: "/nonexistent-1666/workers.pem", installationId: "777" };

export const MINT_401 = "app token: token: POST answered 401";

export const LEDGER_NOW = "2026-10-16T21:20:00Z";

export const ACCOUNT = "a11ign-ai-workers";

/** The wrapper RENDERED by the plugin from a host that declares the workers' App, as the installed one is. */
export const WRAPPER = (() => {
  const rendered = join(temporaryDirectoryForFile("gh-author-fallback-wrapper-"), "gh");
  writeFileSync(rendered, renderedFor(parse({ github: { identity: { workers: WORKERS_APP } } })), { mode: 0o755 });
  return rendered;
})();
