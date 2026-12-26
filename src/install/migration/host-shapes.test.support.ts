/**
 * Test support: the host files the migration is tried on, as the two real hosts and a ticket-only machine hold them.
 */

export const LINEAR = "^mcp__linear__(get|list|search|extract)_";
const SAVE = "^mcp__linear__save_comment$";
export const DESIGN = "^mcp__claude_ai_Figma__(get|read)_";

/** The machine facts every host file names: the project, its checkout and the workers' and leads' gh accounts. */
export const BASE = {
  schema: 1, home: "/home/agent", binDir: "/home/agent/.local/bin", primary: "app", projects: [{ id: "app", checkout: "/home/agent/projects/app" }],
  clones: { "nbl-ui-netbox": "/home/agent/repos/nbl-ui-netbox" }, stateDir: "/home/agent/.local/state/agent-org", _what: "prose, which no reader reads",
  gh: { workers: "/home/agent/workers", leads: "/home/agent/leads", leadsHeader: ["header"], leadsWorkspaces: [{ id: "w6", role: "ceo" }] },
};

/** The agents host, as `host.json` held it on 2026-10-20: a key file, tailscale, the atomic reviewer, a planner, GitHub Apps and the Linear reads. */
export const AGENTS_HOST = {
  ...BASE,
  github: { identity: { scheduler: { mode: "github-apps", appId: 1234, keyPath: "/home/agent/.config/app.pem", installationId: 5678, slug: "agent-org-bot" } } },
  tickets: {
    max: 3, port: 4747, uiPort: 4748, herdrSession: "tickets", linearKey: { path: "/home/agent/.config/linear.key" },
    connectors: [LINEAR, SAVE], workingState: "In Progress", plan: String.raw`-plan-[^/]*\.md$`,
    planner: { run: "Run the nbl-ui:create-ticket skill: unattended: plan {keys} into {dir}", state: "Planned" }, reviewer: "atomic",
    terminal: "http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal", serve: "tailscale", servePorts: { ui: 9443, terminal: 9444 },
    _note: "prose inside tickets",
  },
  _note: "prose at the top",
};

/** The work host: the Keychain key, a Slack publisher with its connectors, the Linear reads beside a design tool, and no reviewer. */
export const WORK_HOST = {
  ...BASE,
  tickets: {
    max: 2, linearKey: { keychain: "agent-org-linear" }, connectors: [LINEAR, DESIGN], workingState: "In Progress", designTools: true,
    publish: { run: "Run the post-pr-to-slack skill on these pull requests: {prs}; then write {dir}/published.json", model: "haiku", effort: "low", connectors: ["^mcp__slack__send"] },
  },
};

/**
 * A ticket-only machine's host file, as the chairman's work Mac holds it: the clones and the tickets, and no `primary`.
 * The project declaration is loaded at import unless the host file has this ticket-only shape (tickets, no primary, no projects), and a doctor that loads it refuses the file.
 */
export const TICKET_ONLY_FILE = { clones: { "nbl-ui-netbox": "/home/agent/repos/nbl-ui-netbox" }, tickets: { linearKey: { keychain: "agent-org-linear" }, port: 4800 } };
