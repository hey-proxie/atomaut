/** The milestones, the editions as Discussions, the draft releases and the schedule's runs. */

import type { FakeRowsWorld } from "../../code-host-rows.ts";
import type { Operations } from "../code-host-board.types.ts";
import { onlyAsked, reachOf, seeded } from "./board-world.ts";

/**
 * The milestones, the editions as Discussions, the draft releases and the schedule's runs.
 * @param world the world a test seeds
 */
export function publishingOperations(world: FakeRowsWorld): Pick<Operations, "allMilestonesOf" | "discussionCategoriesOf" | "discussionEditionsOf" | "createDiscussion" | "updateDiscussion" | "draftReleaseOf" | "createDraftRelease" | "uploadReleaseAsset" | "workflowRunListOf" | "workflowCreatedAtOf"> {
  return {
    ...milestoneAndEditionReadings(world),
    ...editionWritings(world),
    ...releaseOperations(world),
    ...workflowReadings(world),
  };
}

function milestoneAndEditionReadings(world: FakeRowsWorld): Pick<Operations, "allMilestonesOf" | "discussionCategoriesOf" | "discussionEditionsOf"> {
  return {
    allMilestonesOf: allMilestonesReading(world),
    discussionCategoriesOf: discussionCategoriesReading(world),
    discussionEditionsOf: discussionEditionsReading(world),
  };
}

function editionWritings(world: FakeRowsWorld): Pick<Operations, "createDiscussion" | "updateDiscussion"> {
  return {
    createDiscussion: createDiscussionWriting(world),
    updateDiscussion: updateDiscussionWriting(world),
  };
}

function releaseOperations(world: FakeRowsWorld): Pick<Operations, "draftReleaseOf" | "createDraftRelease" | "uploadReleaseAsset"> {
  return {
    draftReleaseOf: draftReleaseReading(world),
    createDraftRelease: draftReleaseWriting(world),
    uploadReleaseAsset: releaseAssetWriting(world),
  };
}

function workflowReadings(world: FakeRowsWorld): Pick<Operations, "workflowRunListOf" | "workflowCreatedAtOf"> {
  return {
    workflowRunListOf: workflowRunListReading(world),
    workflowCreatedAtOf: workflowCreatedAtReading(world),
  };
}

function allMilestonesReading(world: FakeRowsWorld): Operations["allMilestonesOf"] {
  const reach = reachOf(world);
  const board = world.reports.board;
  return ({ repo }) => reach(repo) ?? structuredClone(seeded(board.milestones.get(repo), `milestones of ${repo}`));
}

function discussionCategoriesReading(world: FakeRowsWorld): Operations["discussionCategoriesOf"] {
  return ({ owner, name }) => {
    const held = seededDiscussionsOf(world, owner, name);
    return { repository: { id: held.repositoryId, discussionCategories: { nodes: held.categories.map((c) => ({ ...c })) } } };
  };
}

function discussionEditionsReading(world: FakeRowsWorld): Operations["discussionEditionsOf"] {
  return ({ owner, name }) => ({ repository: { discussions: { nodes: seededDiscussionsOf(world, owner, name).editions.map(({ id, title, url }) => ({ id, title, url })) } } });
}

function seededDiscussionsOf(world: FakeRowsWorld, owner: string, name: string) {
  return seeded(world.reports.board.discussions.get(`${owner}/${name}`), `Discussions of ${owner}/${name}`);
}

function createDiscussionWriting(world: FakeRowsWorld): Operations["createDiscussion"] {
  const board = world.reports.board;
  return ({ repositoryId, categoryId, title, body }) => {
    const held = board.discussions.values().find((entry) => entry.repositoryId === repositoryId);
    if (held === undefined) throw new Error(`the fake holds no repository ${repositoryId}`);
    const id = `D_fake_${held.editions.length + 1}`;
    const url = `https://github.com/fake/discussions/${held.editions.length + 1}`;
    held.editions.unshift({ id, title, url, body, categoryId });
    return { createDiscussion: { discussion: { url } } };
  };
}

function updateDiscussionWriting(world: FakeRowsWorld): Operations["updateDiscussion"] {
  const board = world.reports.board;
  return ({ discussionId, body }) => {
    const edition = board.discussions.values().flatMap((entry) => entry.editions).find((held) => held.id === discussionId);
    if (edition === undefined) throw new Error(`the fake holds no Discussion ${discussionId}`);
    edition.body = body;
    return { updateDiscussion: { discussion: { url: edition.url } } };
  };
}

function draftReleaseReading(world: FakeRowsWorld): Operations["draftReleaseOf"] {
  const board = world.reports.board;
  return ({ repo, tag }) => {
    const held = board.releases.get(`${repo}@${tag}`);
    return held === undefined ? null : { isDraft: held.isDraft };
  };
}

function draftReleaseWriting(world: FakeRowsWorld): Operations["createDraftRelease"] {
  const board = world.reports.board;
  return ({ repo, tag, file }) => {
    board.releases.set(`${repo}@${tag}`, { isDraft: true, assets: [file] });
  };
}

function releaseAssetWriting(world: FakeRowsWorld): Operations["uploadReleaseAsset"] {
  const board = world.reports.board;
  return ({ repo, tag, file }) => {
    const held = seeded(board.releases.get(`${repo}@${tag}`), `release ${repo}@${tag}`);
    held.assets = [...held.assets.filter((asset) => asset !== file), file];
  };
}

function workflowRunListReading(world: FakeRowsWorld): Operations["workflowRunListOf"] {
  const board = world.reports.board;
  return ({ repo, workflow, fields, limit }) => seeded(board.workflowRuns.get(`${repo}@${workflow}`), `runs of ${repo}@${workflow}`).slice(0, limit)
    .map((run) => onlyAsked({ ...run }, fields));
}

function workflowCreatedAtReading(world: FakeRowsWorld): Operations["workflowCreatedAtOf"] {
  const board = world.reports.board;
  return ({ repo, workflow }) => seeded(board.workflowCreated.get(`${repo}@${workflow}`), `workflow ${repo}@${workflow}`);
}
