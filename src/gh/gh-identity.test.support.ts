/** What `gh-identity.test.ts` and `gh-identity.e2e.test.ts` both use. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";

export const { HostConfigRefusalError, parseHostConfig, roleIdentity } = await import("../host/host-config.ts");

export const { wrapperInputsOf } = await import("../plugins/handed-to-plugins/host-place.ts");

export const { renderWrapper } = await import("../../plugins/github/wrapper.ts");

export const { SUPPORTED_SCHEMA } = await import("../project/project-config.ts");

export const HOST = {
  schema: SUPPORTED_SCHEMA, home: "/home/h", binDir: "/home/h/bin", primary: "p", projects: [{ id: "p", checkout: "/home/h/p" }],
  gh: { workers: "/home/h/workers", leads: "/home/h/leads", leadsHeader: [], leadsWorkspaces: [] },
};

export const parse = (extra: Record<string, unknown>) => parseHostConfig(JSON.stringify({ ...HOST, ...extra }), "host.json");

export const APP = { mode: "github-apps", appId: "123456", keyPath: "/home/h/.config/agent-org/apps/a.pem" };

/**
 * The wrapper as the GitHub plugin renders it for a host.
 * @param host the host config, as parsed
 */
export const renderedFor = (host: ReturnType<typeof parse>) => renderWrapper(wrapperInputsOf(host)) as string;

/**
 * The wrapper RENDERED by the plugin, as the installed one is, from a host declaring an app (and a slug, unless the role's slug is null) per role.
 * @param slugs each role's slug, or null for a role declared without one
 */
export function wrapperFor(slugs: Record<string, string | null>) {
  const identity = Object.fromEntries(["scheduler", "workers", "managers"].map((role) => [role, {
    ...APP, appId: `id-${role}`, keyPath: `/nonexistent-791/${role}.pem`, ...(slugs[role] !== null && { slug: slugs[role] }),
  }]));
  const rendered = join(temporaryDirectoryForFile("gh-identity-791-wrapper-"), "gh");
  writeFileSync(rendered, renderedFor(parse({ github: { identity } })), { mode: 0o755 });
  return rendered;
}

export const SLUGS = { scheduler: "a11ign-scheduler", workers: "a11ign-workers", managers: "a11ign-managers" };

export const WRAPPER = wrapperFor(SLUGS);
