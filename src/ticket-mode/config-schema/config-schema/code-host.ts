// @ts-check
/**
 * The settings rows of `gh` and `github`, in the order `config-schema.ts` lists them: the gh accounts, and how each role authenticates.
 */
import type { SchemaEntry } from "../config-schema.types.ts";

const HOST = "host.json" as const;

export const CODE_HOST_ROWS: readonly SchemaEntry[] = [
  { key: "gh", file: HOST, group: "Code host", type: "object", absent: "unset", default: null,
    aliasOf: "tickets.providers.codeHost.gh", explanation: "The routing gh: the folders of the workers' and the leads' accounts, and the leads' workspaces.", breaks: "Required. Without it the host file is refused by name.", edit: { editable: false, why: "an alias; move it with atomaut doctor --fix, to tickets.providers.codeHost.gh" } },
  { key: "gh.workers", file: HOST, group: "Code host", type: "absolute path", absent: "unset", default: null,
    aliasOf: "tickets.providers.codeHost.gh.workers", explanation: "The folder of the workers' gh account.", breaks: "A wrong folder sends workers' GitHub calls to the wrong account.", edit: { editable: false, why: "an alias; move it with atomaut doctor --fix, to tickets.providers.codeHost.gh.workers" } },
  { key: "gh.leads", file: HOST, group: "Code host", type: "absolute path", absent: "unset", default: null,
    aliasOf: "tickets.providers.codeHost.gh.leads", explanation: "The folder of the leads' gh account.", breaks: "A wrong folder sends the leads' GitHub calls to the wrong account.", edit: { editable: false, why: "an alias; move it with atomaut doctor --fix, to tickets.providers.codeHost.gh.leads" } },
  { key: "gh.leadsHeader", file: HOST, group: "Code host", type: "list of text lines", absent: "unset", default: null,
    aliasOf: "tickets.providers.codeHost.gh.leadsHeader", explanation: "The comment lines at the top of the leads' workspaces file.", breaks: "Each line must be text; the file is rendered from it.", edit: { editable: false, why: "an alias; move it with atomaut doctor --fix, to tickets.providers.codeHost.gh.leadsHeader" } },
  { key: "gh.leadsWorkspaces", file: HOST, group: "Code host", type: "list of { id, role }", absent: "unset", default: null,
    aliasOf: "tickets.providers.codeHost.gh.leadsWorkspaces", explanation: "The leads' workspaces, each with the role it plays.", breaks: "Refused by name when an id is not one word.", edit: { editable: false, why: "an alias; move it with atomaut doctor --fix, to tickets.providers.codeHost.gh.leadsWorkspaces" } },
  { key: "gh.leadsWorkspaces[].id", file: HOST, group: "Code host", type: "one word", absent: "unset", default: null,
    aliasOf: "tickets.providers.codeHost.gh.leadsWorkspaces[].id", explanation: "The workspace's id.", breaks: "An id with a space is refused by name.", edit: { editable: false, why: "an alias; move it with atomaut doctor --fix, to tickets.providers.codeHost.gh.leadsWorkspaces[].id" } },
  { key: "gh.leadsWorkspaces[].role", file: HOST, group: "Code host", type: "text", absent: "unset", default: null,
    aliasOf: "tickets.providers.codeHost.gh.leadsWorkspaces[].role", explanation: "The role the workspace plays.", breaks: "A missing role is refused by name.", edit: { editable: false, why: "an alias; move it with atomaut doctor --fix, to tickets.providers.codeHost.gh.leadsWorkspaces[].role" } },
  { key: "github", file: HOST, group: "Code host", type: "object", absent: "default", default: "every role on user accounts",
    aliasOf: "tickets.providers.codeHost.identity", explanation: "How each role authenticates to GitHub.", breaks: "A role that is not one of the four is refused by name, so it would stay on the shared account.", edit: { editable: false, why: "an alias; move it with atomaut doctor --fix, to tickets.providers.codeHost.identity" } },
  { key: "github.identity", file: HOST, group: "Code host", type: "object, keyed by role", absent: "default", default: "every role on user accounts",
    aliasOf: "tickets.providers.codeHost.identity", explanation: "The identity of each role: scheduler, workers, managers or reviewer.", breaks: "A key that is not a role is refused by name.", edit: { editable: false, why: "an alias; move it with atomaut doctor --fix, to tickets.providers.codeHost.identity" } },
  { key: "github.identity.<role>", file: HOST, group: "Code host", type: "object", absent: "default", default: "user-accounts",
    aliasOf: "tickets.providers.codeHost.identity.<role>", explanation: "One role's identity.", breaks: "A user-accounts role that names an app is refused, since the app would be ignored.", edit: { editable: false, why: "an alias; move it with atomaut doctor --fix, to tickets.providers.codeHost.identity.<role>" } },
  { key: "github.identity.<role>.mode", file: HOST, group: "Code host", type: "\"user-accounts\" or \"github-apps\"", absent: "default", default: "user-accounts",
    aliasOf: "tickets.providers.codeHost.identity.<role>.mode", explanation: "Whether the role acts as the person's account or as a GitHub App.", breaks: "Any other value is refused by name.", edit: { editable: false, why: "an alias; move it with atomaut doctor --fix, to tickets.providers.codeHost.identity.<role>.mode" } },
  { key: "github.identity.<role>.appId", file: HOST, group: "Code host", type: "the app's id as GitHub issued it", absent: "unset", default: null,
    aliasOf: "tickets.providers.codeHost.identity.<role>.appId", explanation: "The App's id. Required with github-apps.", breaks: "A missing or malformed id is refused by name, and the role cannot mint its token.", edit: { editable: false, why: "an alias; move it with atomaut doctor --fix, to tickets.providers.codeHost.identity.<role>.appId" } },
  { key: "github.identity.<role>.keyPath", file: HOST, group: "Code host", type: "absolute path", absent: "unset", default: null, secret: "path",
    aliasOf: "tickets.providers.codeHost.identity.<role>.keyPath", explanation: "The file of the App's private key. The key is never read by this page.", breaks: "Required with github-apps. A wrong path means the role cannot mint its token.", edit: { editable: false, why: "an alias; move it with atomaut doctor --fix, to tickets.providers.codeHost.identity.<role>.keyPath" } },
  { key: "github.identity.<role>.installationId", file: HOST, group: "Code host", type: "the installation's id as GitHub issued it", absent: "unset", default: null,
    aliasOf: "tickets.providers.codeHost.identity.<role>.installationId", explanation: "The installation of the App the token is minted for, when there is more than one.", breaks: "A malformed id is refused by name.", edit: { editable: false, why: "an alias; move it with atomaut doctor --fix, to tickets.providers.codeHost.identity.<role>.installationId" } },
  { key: "github.identity.<role>.slug", file: HOST, group: "Code host", type: "the app's slug, without [bot]", absent: "unset", default: null,
    aliasOf: "tickets.providers.codeHost.identity.<role>.slug", explanation: "The App's slug, as its page on GitHub names it. The writes are authored as the slug with [bot].", breaks: "Written with [bot], it is refused by name, since the suffix would be added twice.", edit: { editable: false, why: "an alias; move it with atomaut doctor --fix, to tickets.providers.codeHost.identity.<role>.slug" } },
];
