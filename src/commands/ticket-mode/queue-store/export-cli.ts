#!/usr/bin/env node
import { serviceState, defaultServiceDependencies } from "../../../install/service.ts";
import { refuseUnknownFlags } from "../../../lib/cli-flags.ts";
import { printed, exportQueue } from "../../../ticket-mode/queue-store/export-command.ts";
import { hostSettingsOf } from "../../../ticket-mode/worktree-command.ts";

refuseUnknownFlags([], { entry: import.meta.url, command: "atomaut ticket:queue-export" });
process.exitCode = printed(exportQueue({ settings: () => hostSettingsOf(process.env), isRunning: () => serviceState("instance", defaultServiceDependencies()) === "running" }));
