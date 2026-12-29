/** The checks of the pull requests found by what names them: a key, or the dependency bot. */

import { DEPENDENCY_PULL_AUTHOR } from "../../../contracts/code-host.ts";
import type { Subject } from "../../rows-support.types.ts";
import { expect, isObject, isString } from "../../suite.ts";
import type { Conditional } from "../../suite.types.ts";
import { withFeature, withFeatureGiven } from "../probe-guards.ts";
import { MISSING_REPOSITORY } from "./refusals.ts";

export const NAMING_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "pullsNaming answers null for a repository it cannot read": withFeature("pullsNaming", "the code host has no pullsNaming, which is optional (contract 1.18)",
    async ({ host, probe }) => expect(await host.pullsNaming("ZZZ-1", [probe.repository, MISSING_REPOSITORY]) === null, "pullsNaming must answer null when any repository cannot be read: null is never 'none names it'")),
  "pullsNaming lists the pull requests that name a key, with their state": withFeatureGiven({ feature: "pullsNaming", detail: "named" }, "the code host has no pullsNaming (optional, contract 1.18) or the probe names no pull request that names a key", async ({ host, given }) => {
    const { key, repository, url, state } = given;
    const found = await host.pullsNaming(key, [repository]);
    expect(Array.isArray(found), `pullsNaming(${key}, [${repository}]) must read a list`);
    const pull = found.find((candidate) => candidate.url === url);
    expect(isObject(pull) && pull.repo === repository && pull.state === state && isString(pull.body), `pullsNaming(${key}, [${repository}]) must list ${url} as { url, repo: ${repository}, state: ${state}, body }`);
    expect(found.every((candidate) => ["open", "merged", "closed"].includes(candidate.state) && candidate.repo === repository), "every pull request listed is of a repository asked about, in a state of open, merged or closed");
  }),
  "openDependencyPulls answers null for a repository it cannot read": withFeature("openDependencyPulls", "the code host has no openDependencyPulls, which is optional (contract 1.19)",
    async ({ host }) => expect((await host.openDependencyPulls(MISSING_REPOSITORY)) === null, "openDependencyPulls must answer null for a repository it cannot read: null is never 'the bot opened none'")),
  "openDependencyPulls lists the pull requests the dependency bot opened, and no one else's": withFeatureGiven({ feature: "openDependencyPulls", detail: "dependency" }, "the code host has no openDependencyPulls (optional, contract 1.19) or the probe names no pull request the dependency bot opened", async ({ host, given }) => {
    const { repository, url, foreign } = given;
    const found = (await host.openDependencyPulls(repository));
    expect(Array.isArray(found), `openDependencyPulls(${repository}) must read a list`);
    const pull = found.find((candidate) => candidate.url === url);
    expect(isObject(pull) && isString(pull.title) && isString(pull.headRefName) && isString(pull.headSha) && pull.headSha !== "" && isString(pull.body) && Number.isSafeInteger(pull.number) && pull.author === DEPENDENCY_PULL_AUTHOR,
      `openDependencyPulls(${repository}) must list ${url} as { url, number, title, headRefName, headSha, author: ${DEPENDENCY_PULL_AUTHOR}, body }`);
    expect(found.every((candidate) => candidate.author === DEPENDENCY_PULL_AUTHOR && candidate.url !== foreign), `openDependencyPulls(${repository}) must list no pull request the bot did not open, ${foreign} among them`);
  }),
};
