/** What `reviewer-app-role.test.ts` and `reviewer-app-role.e2e.test.ts` both use. */



import { renderWrapper } from "../../../plugins/github/wrapper.ts";
import { parseHostConfig } from "../../host/host-config.ts";
import { wrapperInputsOf } from "../../plugins/handed-to-plugins/host-place.ts";
import { SUPPORTED_SCHEMA } from "../../project/project-config.ts";
import { reviewerEnvironment } from "../../ticket-mode/reviewer-gate/reviewer-environment.ts";

export const HOST = {
  schema: SUPPORTED_SCHEMA, home: "/home/h", binDir: "/home/h/bin", primary: "p", projects: [{ id: "p", checkout: "/home/h/p" }],
  gh: { workers: "/home/h/workers", leads: "/home/h/leads", leadsHeader: [], leadsWorkspaces: [] },
};

export const parse = (extra: Record<string, unknown>) => parseHostConfig(JSON.stringify({ ...HOST, ...extra }), "host.json");

/**
 * The wrapper as the GitHub plugin renders it for a host (A11-160: the renderer is the plugin's).
 * @param host the parsed host config to render for
 */
export const renderedFor = (host: ReturnType<typeof parse>) => renderWrapper(wrapperInputsOf(host)) as string;

export const REVIEWER_APP = { mode: "github-apps", appId: "424242", keyPath: "/home/h/.config/agent-org/apps/a11ign-reviewer.pem", slug: "a11ign-reviewer" };

/** The value the wake side puts in the reviewer instance's environment: the wrapper is driven with THIS, so the two halves cannot drift apart. */
export const REVIEWER_ROLE = reviewerEnvironment("reviewer-7").ATOMAUT_GH_ROLE;

export const LEDGER_NOW = "2026-10-11T12:00:00Z";

export const BOT = "a11ign-bot";
