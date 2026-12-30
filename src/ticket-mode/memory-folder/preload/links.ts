/**
 * The link under TMPDIR of a folder made in memory (HEY-494): a program that did not make the folder finds it there by listing. It is made with the folder and goes with it.
 *
 * Installed beside `preload.ts` as CommonJS, and under the same limits: see there.
 *
 * @module
 */
import type { Act, ActLater, Disposable, FolderPlan, Link, LinkCalls, Links, NodePath, Place, Utility } from "../preload.types.ts";

const path: NodePath = require("path");
const { promisify }: Utility = require("util");
const { folderNamed }: FolderPlan = require("./folder-plan.cjs");

/**
 * Links the folder just made under TMPDIR and answers `made`. THROWS when the link cannot be made, with the empty memory folder removed; one that will not go is left, and goes with the run's memory folder.
 * @param place the session's variables and the link calls
 * @param place.environment the session's variables
 * @param place.links what makes and removes a link
 * @param made what mkdtemp answered
 */
function linkedNow({ environment, links }: Place, made: unknown): unknown {
  const link = linkFor(environment, made);
  if (link === null) return made;
  const failed = failureNow(() => links.symlinkSync(link.to, link.at));
  if (failed === null) return isDisposable(made) ? unlinkingNow(made, () => links.unlinkSync(link.at)) : made;
  failureNow(() => links.rmdirSync(link.to));
  throw failed;
}

/**
 * {@link linkedNow} for a form that must not hold the event loop.
 * @param environment the session's variables
 * @param calls the link calls that answer a promise
 * @param made what mkdtemp answered
 */
async function linkedLater(environment: Place["environment"], calls: LinkCalls["promises"], made: unknown): Promise<unknown> {
  const link = linkFor(environment, made);
  if (link === null) return made;
  const failed = await failureOf(() => calls.symlink(link.to, link.at));
  if (failed === null) return isDisposable(made) ? unlinkingLater(made, () => calls.unlink(link.at)) : made;
  await failureOf(() => calls.rmdir(link.to));
  throw failed;
}

/**
 * `made`, whose removal takes the folder's link with it. A folder that will not go reaches the caller, and keeps its link; a link that will not go is left dangling.
 * @param made what a synchronous disposable form answered
 * @param unlink removes the link
 */
function unlinkingNow(made: Disposable, unlink: Act): Disposable {
  const { remove } = made;
  const removeBoth = () => {
    remove();
    failureNow(unlink);
  };
  return Object.assign(made, { remove: removeBoth, [Symbol.dispose]: removeBoth });
}

/**
 * {@link unlinkingNow} for a form that answers a promise.
 * @param made what an asynchronous disposable form answered
 * @param unlink removes the link
 */
function unlinkingLater(made: Disposable, unlink: ActLater): Disposable {
  const { remove } = made;
  const removeBoth = async () => {
    await remove();
    await failureOf(unlink);
  };
  return Object.assign(made, { remove: removeBoth, [Symbol.asyncDispose]: removeBoth });
}

/** What the call `act` throws, or null when it ends. */
function failureNow(act: Act): Error | null {
  try {
    act();
    return null;
  } catch (error) {
    return error as Error;
  }
}

/** {@link failureNow} for an `act` that answers a promise. */
async function failureOf(act: ActLater): Promise<Error | null> {
  try {
    await act();
    return null;
  } catch (error) {
    return error as Error;
  }
}

/** Whether `made` is what a disposable form answers: the folder's path and what removes it. */
function isDisposable(made: unknown): made is Disposable {
  return typeof made === "object" && made !== null && "remove" in made;
}

/**
 * The link a folder just made needs, or null when the answer is no path directly in the memory folder (an `encoding` of hex or base64). A Buffer's text is its path.
 * @param environment the session's variables
 * @param made what mkdtemp answered
 */
function linkFor(environment: Place["environment"], made: unknown): Link | null {
  const to = String(isDisposable(made) ? made.path : made);
  if (path.dirname(to) !== path.resolve(folderNamed(environment, "ATOMAUT_MEMORY_FOLDER"))) return null;
  return { to, at: path.join(folderNamed(environment, "ATOMAUT_SESSION_TMPDIR"), path.basename(to)) };
}

/**
 * The callback functions of `links` as the promise ones that {@link linkedLater} calls. A callback form answers a path alone, so nothing is unlinked through these.
 * @param links what makes and removes a link
 */
function asPromised(links: LinkCalls): LinkCalls["promises"] {
  return { symlink: promisify(links.symlink), rmdir: promisify(links.rmdir), unlink: links.promises.unlink };
}

module.exports = { asPromised, failureOf, linkedLater, linkedNow } satisfies Links;
