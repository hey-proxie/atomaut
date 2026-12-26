#!/usr/bin/env node
import { windowReportMain } from "../engineer-route/route-window-report.ts";

await windowReportMain(process.argv.slice(2));
