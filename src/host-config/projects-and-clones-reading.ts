/**
 * How the projects a host serves are read, and where the clone of each keyed code repository lives (`clones`, #2969). A project's checkout and its settings root are paths the host declares, refused unless absolute.
 * A leaf: it imports the field readers of `declaration-fields.ts`.
 */
import { HostConfigRefusal, optionalPath, requiredList, requiredObject, requiredPath, requiredString } from "./declaration-fields.ts";

export type HostProject = { id: string, checkout: string, settings?: string };

/**
 * @param host the declaration's parsed object
 * @param source the file the value came from
 * @returns the declared projects
 */
export function readProjects(host: Record<string, unknown>, source: string): HostProject[] {
  const list = requiredList({ from: host, name: "projects", at: "", source });
  if (list.length === 0) throw new HostConfigRefusal("projects", "it is empty; a host serves at least one project", { source });
  const seen = new Set();
  return list.map((entry, index) => readProject({ entry, index, seen, source }));
}

/**
 * @param field the entry, its index in the list, the ids already read, and the file the value came from
 * @param field.entry the project as written
 * @param field.index the entry's index in the list
 * @param field.seen the ids of the projects read before this one
 * @param field.source the file the value came from
 * @returns the project
 */
function readProject({ entry, index, seen, source }: { entry: unknown; index: number; seen: Set<unknown>; source: string; }): HostProject {
  const at = `projects[${index}].`;
  const project = requiredObject(entry, `projects[${index}]`, source);
  const id = requiredString({ from: project, name: "id", at, source });
  if (id === "" || seen.has(id)) throw new HostConfigRefusal(`${at}id`, id === "" ? "it is empty" : `\`${id}\` is declared twice`, { source });
  seen.add(id);
  const checkout = requiredPath({ from: project, name: "checkout", at, source });
  const settings = optionalPath({ from: project, name: "settings", at, source });
  return settings === undefined ? { id, checkout } : { id, checkout, settings };
}

/**
 * `clones` (#2969, read here by #2991 so `host.json` has one reader): where the clone of each KEYED code repository lives, by key. A
 * clone is a machine fact no repository can know, and it is not a `projects` entry. ABSENT is a host with no keyed repository; a
 * declared one is refused like any path, so a relative clone never reaches a `git -C`.
 * @param host the declaration's parsed object
 * @param source the file the value came from
 * @returns the clone of each key, or undefined when there is none
 */
export function readClones(host: Record<string, unknown>, source: string): Readonly<Record<string, string>> | undefined {
  if (!Object.hasOwn(host, "clones")) return undefined;
  const clones = requiredObject(host.clones, "clones", source);
  return Object.freeze(Object.fromEntries(Object.keys(clones).map((key) => [key, requiredPath({ from: clones, name: key, at: "clones.", source })])));
}
