// @ts-check
/** module: a plan's claim on another ticket's own folder, which holds nothing (HEY-319) -- PURE. Like the rest of `board-view/`, it is sent to the browser as one script. */

/** A folder that another ticket's key names: the repository-prefixed folder, ending in `/`, and that key. */
export type OtherTicketFolder = Readonly<{ folder: string; ticket: string }>;

/**
 * The folder of another ticket that the repository-prefixed `path` lies in, for a plan of the ticket `key`, or null. It is the first folder segment that starts with a ticket key of `key`'s own team (`a11-865/`, `A11-865-rerun/`, in either
 * case) other than `key`. A digit after the number makes it another key. A path with a folder of `key`'s own is its own, and a file's name is not read. PURE.
 */
export function otherTicketFolder(key: string, path: string): OtherTicketFolder | null {
  const cut = path.indexOf(":");
  const folders = path.slice(cut + 1).split("/").slice(0, -1);
  const team = key.slice(0, key.lastIndexOf("-"));
  const keyed = new RegExp(`^${team}-\\d+`, "i");
  const named = folders.map((folder) => keyed.exec(folder)?.[0].toUpperCase() ?? null);
  if (named.includes(key.toUpperCase())) return null;
  const at = named.findIndex((ticket) => ticket !== null);
  return at === -1 ? null : { folder: `${path.slice(0, cut + 1)}${folders.slice(0, at + 1).join("/")}/`, ticket: named[at] as string };
}
