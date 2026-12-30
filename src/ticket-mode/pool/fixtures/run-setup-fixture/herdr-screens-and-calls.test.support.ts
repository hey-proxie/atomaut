/** What a fake herdr's screen shows, and the calls a test reads back from it. */

import type { CallLog } from "./herdr-screens-and-calls.test.support.types.ts";

export const TRUST = (path: string) => [
  " Accessing workspace:", "", ` ${path.slice(0, 40)}`, ` ${path.slice(40)}`, "",
  " Quick safety check: Is this a project you created or one you trust? (Like your own code, a",
  " ❯ No, exit", "   Yes, I trust this folder",
].join("\n");
export const keysSent = (calls: string[][]) => calls.filter((arguments_) => arguments_.includes("send-keys"));
export const promptsSent = (calls: string[][]) => calls.filter((arguments_) => arguments_.includes("agent") && arguments_.includes("prompt"));

export const closes = (h: CallLog, workspace: string) => h.calls.filter((arguments_) => arguments_.includes("close") && arguments_.includes(workspace)).length;
