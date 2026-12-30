// @ts-check
/**
 * The settings rows of the host file's own top level, in the order `config-schema.ts` lists them: the machine, what it installs, where it keeps state and which repositories it has.
 */
import type { SchemaEntry } from "../config-schema.types.ts";
import { INSTALLED_UNIT_ROWS } from "../config-schema-installed-units.ts";

const HOST = "host.json" as const;

export const HOST_MACHINE_ROWS: readonly SchemaEntry[] = [
  { key: "schema", file: HOST, group: "Machine", type: "the number 1", absent: "unset", default: null,
    explanation: "Always 1, and it never changes: every installed version refuses any other value. `formatVersion` counts the shapes of the file.", breaks: "The host file is refused by name, and nothing on the machine starts.", edit: { editable: false, why: "the format version: a change refuses the whole file" } },
  { key: "formatVersion", file: HOST, group: "Machine", type: "a whole number, 1 or more", absent: "unset", default: null,
    explanation: "The shape the host file has, which an update raises as it migrates it. Absent means 1.", breaks: "No migration runs on a value that is not a whole number of 1 or more, and `doctor` fails it.", edit: { editable: false, why: "the format number: only a migration raises it" } },
  { key: "home", file: HOST, group: "Machine", type: "absolute path", absent: "unset", default: null,
    explanation: "The home directory the tool serves.", breaks: "Refused by name when the host file is read as a whole, which the readers do for every command.", edit: { editable: true, input: "text", applies: "unit", unit: "the units this machine installs for its host file", dangerous: "The home directory the tool serves: moving it points every reader at another machine's state." } },
  { key: "binDir", file: HOST, group: "Machine", type: "absolute path", absent: "default", default: "~/.local/bin",
    explanation: "The folder the routing gh and the atomaut launcher are installed in. A worker may not write to it.", breaks: "A relative path is refused by name. Pointing it at a folder on the PATH of a worker lets a worker reach the launcher.", edit: { editable: true, input: "text", applies: "unit", unit: "the units this machine installs for its host file", dangerous: "The folder the launcher and routing gh are installed in: a folder on a worker's PATH lets a worker reach the launcher." } },
  { key: "primary", file: HOST, group: "Machine", type: "the id of one of projects", absent: "unset", default: null,
    explanation: "The project this machine's own units and checkout belong to. A machine that runs only the board declares none.", breaks: "Not the id of a listed project is refused by name, and the project's commands read the wrong checkout.", edit: { editable: true, input: "text", applies: "unit", unit: "the units this machine installs for its host file", dangerous: "The project this machine's own units and checkout belong to: a wrong one runs the project's commands in another checkout." } },
  { key: "projects", file: HOST, group: "Machine", type: "non-empty list of { id, checkout, settings? }", absent: "unset", default: null,
    explanation: "The projects this host serves, each with the checkout it is kept in and, when they are kept apart from it, the folder its settings are in.", breaks: "An empty list, or an id declared twice, is refused by name.", edit: { editable: true, input: "json", applies: "unit", unit: "the units this machine installs for its host file", dangerous: "The projects this host serves and their checkouts: a wrong checkout runs the project's commands in the wrong folder." } },
  { key: "projects[].id", file: HOST, group: "Machine", type: "text", absent: "unset", default: null,
    explanation: "The project's id, which `primary` names.", breaks: "An empty id, or one declared twice, is refused by name.", edit: { editable: false, why: "a list is changed as a whole: edit projects" } },
  { key: "projects[].checkout", file: HOST, group: "Machine", type: "absolute path", absent: "unset", default: null,
    explanation: "The checkout the project is kept in on this machine.", breaks: "A relative path is refused, and the project's commands run in the wrong folder.", edit: { editable: false, why: "a list is changed as a whole: edit projects" } },
  { key: "projects[].settings", file: HOST, group: "Machine", type: "absolute path", absent: "default", default: "the project's checkout", explanation: "The folder the project's settings are kept in on this machine, apart from the repository its checkout holds: its `.agent-org/` (project.json, roles, memories, switches). By convention ~/.agent-org/projects/<id>. Paths in the settings that start with `.agent-org/` are read here, and every other relative path, which names a file of the repository, in the checkout.", breaks: "A relative path is refused by name. A folder with no `.agent-org/project.json` stops every command of the project, naming the file.", edit: { editable: false, why: "a list is changed as a whole: edit projects" } },
  ...INSTALLED_UNIT_ROWS,
  { key: "stateDir", file: HOST, group: "Machine", type: "absolute path", absent: "default", default: "~/.local/state/atomaut",
    explanation: "Where the tool keeps its state files: the queue, each ticket's brief, attachments and outcome, the choice, and the machine's own records.", breaks: "A relative path is refused. Moving it moves where every reader looks, so the queue and its records are not found where they were.", edit: { editable: true, input: "text", applies: "unit", unit: "the units this machine installs for its host file", dangerous: "Where the queue and the machine's records are kept: moving it leaves them where no reader looks." } },
  { key: "clones", file: HOST, group: "Machine", type: "map of repository name to absolute path", absent: "unset", default: null,
    explanation: "The local checkout of each repository a ticket can be queued to, by the name the ticket names it with. A pull request of one of these repositories of the org is reviewed by the tickets' reviewer, `ticket:review` included, with no entry in the project's `code`.", breaks: "Ticket mode refuses a host file with no clones. A relative path is refused, so a worker would start in the wrong folder.", edit: { editable: false, why: "an object of repositories: edit one of its keys, clones.<name>" } },
  { key: "clones.<name>", file: HOST, group: "Machine", type: "absolute path", absent: "unset", default: null,
    explanation: "The checkout of the repository the key names.", breaks: "A relative path is refused by name, and a checkout that is not there stops the worker for that repository.", edit: { editable: true, input: "text", applies: "board", dangerous: "The checkout a worker starts in for this repository: a wrong one sends its work to another checkout." } },
  { key: "tickets", file: HOST, group: "Machine", type: "object", absent: "default", default: "the built-in default of each key below",
    explanation: "Ticket mode's settings. Each key is described under its own group below.", breaks: "A key misspelt in this block is ignored without a word, and its default applies.", edit: { editable: false, why: "an object of ticket keys: edit one of its keys" } },
];
