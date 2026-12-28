/**
 * The tracker contract's version, `<major>.<minor>`: a minor only adds, and a major breaks (`src/plugins/version.ts`). 1.11 (A11-535) adds the optional `activeTicketCount`, `closedTickets` and `archive`: the board counts
 * the tickets the tracker holds against its plan's limit, reports one near or at it, and archives a ticket some days after it closed, so a tracker on a plan with a limit (Linear's free plan, 250) keeps taking new tickets.
 * Each is optional, so a 1.10 tracker still passes: the board then counts nothing and archives nothing. 1.12 (A11-507) adds the optional `unlink`: a person's session removes a relation `link` would have made, such as
 * a stale blocker, through `atomaut mcp` and the board's route, never a tracker client of its own. It is optional, so a 1.11 tracker still passes: the board's route refuses the removal with a sentence naming the tracker.
 * 1.13 (A11-559) adds the optional `labelled` and `Ticket.createdAt`: the open tickets that carry a label and have not started, which the board fills idle slots from. Both are optional, so a 1.12 tracker still passes: the board then fills nothing.
 * 1.15 (HEY-285) adds the optional `runFiling`: the board files a new-ticket run's tickets itself. Optional, so a 1.14 tracker still passes: its runs file their own.
 * 1.16 (HEY-288) adds the optional `changedSince`: the board reads a ticket's state and text again only when it changed. Optional, so a 1.15 tracker still passes: every ticket is read at each refresh.
 * 1.17 (HEY-420) adds the optional `alike` of `search`'s options: a tracker whose search matches every word answers every open ticket. Optional, so a 1.16 tracker still passes: it ignores it.
 * 1.18 says no assignee and no project summary by leaving the field of a `Ticket` out, no longer as `null`; a `null` a 1.17 tracker answers is read as left out.
 */
export const TRACKER_CONTRACT_VERSION = "1.18";

/** The reviewer contract's version, `<major>.<minor>`: a minor only adds, and a major breaks (`src/plugins/version.ts`). 2.1 (A11-496) adds the optional `text` and `trust` of a `stuck` {@link ReviewerDialog}. 2.2 (A11-549) adds the optional `approvalOnlyRed` of a {@link ReviewBrief}. 2.3 (HEY-82) adds the optional `rereview.askedDecision` of a {@link ReviewBrief}. 2.4 (HEY-260) adds the optional `progress` and `nudge`, and the optional `stalled` of a retire and `fallback` of a start. 2.5 (HEY-275) adds the optional `blockedOf`. 2.6 (HEY-337) adds the optional `claimWaits` of a start. 2.7 (HEY-407) adds the optional `seatLabelOf`. */
export const REVIEWER_CONTRACT_VERSION = "2.7";

/** The code host contract's version, `<major>.<minor>`: a minor only adds, and a major breaks (`src/plugins/version.ts`). 4.9 (HEY-82) adds the optional `Review.body`; 4.10 (HEY-109) adds the optional `currentRepositoryName`; 4.11 (HEY-23) adds the optional `readStackSettles`; 4.12 (HEY-171) adds the optional `readPullMerge`; 4.13 (HEY-198) adds the optional `BranchCiRun.attempt` and makes `readBranchCi`'s `settled` a map of run id to held attempt; 4.14 (HEY-264) adds the optional `CiRun.attempt`, `startedAt` and `jobList`, and `readRunArtifacts`; 4.15 (HEY-305) adds the optional `PullRecord.holdEvents`; 4.16 (HEY-303) adds the optional `readWorkflowStanding`; 4.17 (HEY-278) adds the optional `PullFeedback.running` and `cancelled`, `readUsualDurations` and `cancelRuns`; 4.18 (HEY-287) adds the optional `listenToPull`; 4.19 (HEY-342) adds the optional `event` of `recentWorkflowRuns`; 5.0 takes the later arguments of `readPullFeedback` and of four `rows` operations as one object; 5.1 (HEY-368) adds the optional `PullMergeState.queuePosition`; 5.2 (HEY-369) adds the optional `PullFeedback.bodyEditedAt` and `fromFork`, `CiJob.completedAt` and `CiJob.failedSteps`; 5.3 (HEY-388) adds the optional `readArtifactFiles`; 5.4 (HEY-392) adds the optional `canPushTo`; 5.5 (HEY-394) adds the optional `CiRun.headSha`, `CiJob.notAcquired`, `createdAt`, `labels` and `detailsUrl`; 5.6 (HEY-396) adds the optional `readApprovedUnqueued`, `readQueuedHead`, `PullRecord.queueRemoval` and `PullRecord.uncheckedSince`; 5.7 (HEY-75) adds the optional `repositories.listRepositories` and `readRepositoryName`; 5.8 (HEY-409) adds the optional `readMergedDescription` and `MergedFindings.unread`; 5.9 (HEY-440) adds the optional `readMergedPulls`; 5.10 (HEY-448) adds the optional `options.onNoAnswer` of `readCheckLog` and `RetargetRequest.onUnread`; 5.11 (HEY-469) adds the optional `readReleasesHolding`; 5.12 says each "nothing" one way: `verdictAtHead` adds `none` and `bodyEditedAt` adds `never`, and a field 5.11 could answer `null` is left out (core still reads a `null`); 5.13 (HEY-534) adds the optional `ref` of `rows.rawFileTextOf`. */
export const CODE_HOST_CONTRACT_VERSION = "5.13";

/** The exposure contract's version, `<major>.<minor>`: a minor only adds, and a major breaks (`src/plugins/version.ts`). */
export const EXPOSURE_CONTRACT_VERSION = "1.2";

/** The messaging contract's version, `<major>.<minor>`: a minor only adds, and a major breaks (`src/plugins/version.ts`). What 1.2 adds is in `docs/messaging.md`. */
export const MESSAGING_CONTRACT_VERSION = "1.2";

/** The publisher contract's version, `<major>.<minor>`: a minor only adds, and a major breaks (`src/plugins/version.ts`). */
export const PUBLISHER_CONTRACT_VERSION = "1.1";
