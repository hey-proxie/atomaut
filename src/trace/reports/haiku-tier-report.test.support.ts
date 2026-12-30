import { HAIKU_TIER_LABEL } from "../../worker-profile.ts";
import type { FixtureCloser } from "./haiku-tier-report.types.ts";

export const T0 = Date.UTC(2026, 9, 10);

export const HOUR = 3_600_000;

export const closedAt = new Date(T0 + HOUR).toISOString();

export const ghIssue = (number: number, closer?: FixtureCloser, labels = [{ name: HAIKU_TIER_LABEL }]) =>
  ({ number, labels, closedAt, ...(closer && { closedByPullRequestsReferences: [closer] }) });
