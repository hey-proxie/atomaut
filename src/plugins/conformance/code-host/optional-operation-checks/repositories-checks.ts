/** The checks of the repositories a person can pick. */

import { present } from "../../../../lib/present.ts";
import type { Subject } from "../../rows-support.types.ts";
import { expect, hasFunctions, isObject, isString } from "../../suite.ts";
import type { Conditional } from "../../suite.types.ts";
import { withRepositories } from "../probe-guards.ts";

export const REPOSITORIES_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "readOwners lists the account first, and readRepositories answers null for an owner it cannot ask about": withRepositories("the repositories a person can pick are not asked", ({ repositories }) => {
    expect(hasFunctions(repositories, ["readOwners", "readRepositories", "repositoryOfRemote", "cloneCommand", "cloneRepository"]), "the repositories group has readOwners, readRepositories, repositoryOfRemote, cloneCommand and cloneRepository functions");
    const owners = repositories.readOwners();
    expect(owners === null || (Array.isArray(owners) && owners.length > 0 && owners[0].kind === "account" && owners.slice(1).every((owner) => owner.kind === "organisation") && owners.every((owner) => isString(owner.login) && owner.login !== "")),
      "readOwners() must be null (could not ask), or the signed-in account first and then the organisations, each with a login");
    expect(repositories.readRepositories({ login: "no-such-owner-on-this-host", kind: "organisation" }) === null, "readRepositories must answer null for an owner it cannot ask about: null is never 'it has no repositories'");
    const listed = repositories.listRepositories?.({ login: "no-such-owner-on-this-host", kind: "organisation" });
    expect(listed === undefined || (isObject(listed) && !Array.isArray(listed) && ("unreadable" in listed ? isString(listed.unreadable) && listed.unreadable !== "" : "rateLimitedUntil" in listed && isString(listed.rateLimitedUntil))),
      "listRepositories, where there is one, must answer { unreadable } or { rateLimitedUntil } for an owner it cannot ask about");
  }),
  "repositoryOfRemote names the repository of its own remote URLs, and of no other host's": withRepositories("the repositories a person can pick are not asked", ({ repositories, probe }) => {
    const urls = probe.remote?.urls ?? [];
    for (const url of urls) expect(JSON.stringify(repositories.repositoryOfRemote(url)) === JSON.stringify(present(probe.remote, "the remote named by the probe").repository), `repositoryOfRemote(${url}) must name ${present(probe.remote, "the remote named by the probe").repository.fullName}`);
    expect(repositories.repositoryOfRemote("https://example.com/owner/name") === null, "repositoryOfRemote must answer null for another host's URL");
    expect(repositories.repositoryOfRemote("") === null, "repositoryOfRemote must answer null for what is no remote");
    expect(isString(repositories.cloneCommand("owner/name", "/work/name")) && repositories.cloneCommand("owner/name", "/work/name").includes("owner/name") && repositories.cloneCommand("owner/name", "/work/name").includes("/work/name"), "cloneCommand must name the repository and the path");
  }),
};
