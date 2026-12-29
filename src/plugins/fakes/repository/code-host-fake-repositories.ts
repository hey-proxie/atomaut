/**
 * The fake code host's repositories: the owners and repositories a test seeds, and the clones the fake makes into the folders it is asked to clone into.
 */
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { attempt } from "../../../lib/attempt.ts";
import type { CodeHostRepositories } from "../../contracts/code-host/repository-picking.types.ts";
import type { FakeRepositories } from "./code-host-fake-state.types.ts";

const GITHUB_REMOTE = /^(?:(?:git\+)?(?:https?|ssh|git):\/\/(?:[^@/]+@)?github\.com(?::\d+)?\/|(?:[^@/\s]+@)?github\.com:)([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/i;

/**
 * The group over what a test seeded. A clone makes the destination, so the folder it clones into holds a checkout the scan finds; it fails as the test says, and where the destination holds something already.
 * @param state what the test seeded for the repositories
 * @param calls where each read is recorded
 */
export function repositoriesOf(state: FakeRepositories, calls: string[]): CodeHostRepositories {
  return { ...ownersReadOf(state, calls), ...listingOf(state, calls), ...remoteOf(), ...cloneOf(state, calls) };
}

function ownersReadOf(state: FakeRepositories, calls: string[]): Pick<CodeHostRepositories, "readOwners" | "readRepositories"> {
  return {
    readOwners() {
      calls.push("readOwners");
      return state.owners;
    },
    readRepositories(owner) {
      calls.push(`readRepositories ${owner.login}`);
      return state.byOwner.get(owner.login) ?? null;
    },
  };
}

function listingOf(state: FakeRepositories, calls: string[]): Pick<CodeHostRepositories, "listRepositories"> {
  return {
    listRepositories(owner) {
      calls.push(`listRepositories ${owner.login}`);
      return state.byOwner.get(owner.login) ?? { unreadable: `no such owner: ${owner.login}` };
    },
  };
}

function remoteOf(): Pick<CodeHostRepositories, "repositoryOfRemote" | "cloneCommand"> {
  return {
    repositoryOfRemote(url) {
      const match = GITHUB_REMOTE.exec(url.trim());
      return match === null ? null : { name: match[2], fullName: `${match[1]}/${match[2]}` };
    },
    cloneCommand: (fullName, path) => `gh repo clone ${fullName} ${path}`,
  };
}

function cloneOf(state: FakeRepositories, calls: string[]): Pick<CodeHostRepositories, "cloneRepository"> {
  return {
    cloneRepository(fullName, path) {
      calls.push(`cloneRepository ${fullName} ${path}`);
      return cloneInto(state, fullName, path);
    },
  };
}

function cloneInto(state: FakeRepositories, fullName: string, path: string): string | null {
  const failure = state.cloneFailures.get(fullName);
  if (failure !== undefined) return failure;
  if (isNonEmptyDirectory(path)) return `destination path '${path}' already exists and is not an empty directory.`;
  mkdirSync(dirname(path), { recursive: true });
  makeCheckout(fullName, path);
  state.cloned.push({ fullName, path });
  return null;
}

/** Whether `path` is a directory with something in it. One that cannot be listed holds nothing: the clone makes it. */
function isNonEmptyDirectory(path: string): boolean {
  const listed = attempt(() => readdirSync(path));
  return listed.ok && listed.value.length > 0;
}

/**
 * The fake's checkout: a directory whose `.git/config` names `fullName`'s GitHub address, which is all the scan of a folder reads.
 * @param fullName the repository's `owner/name`
 * @param path the folder the checkout is made in
 */
function makeCheckout(fullName: string, path: string): void {
  mkdirSync(join(path, ".git"), { recursive: true });
  writeFileSync(join(path, ".git", "config"), `[remote "origin"]\n\turl = https://github.com/${fullName}.git\n`);
}

