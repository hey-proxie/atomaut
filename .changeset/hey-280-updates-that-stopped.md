---
"atomaut": patch
---

The board notices when automatic updates stop: `needs_attention` lists an auto-update that is not registered, does not run, or has not checked for an hour, and the instance starts one whose rename was cut short. `atomaut stop auto-update` and `onboard --no-auto-update` record that updates are off on purpose, which is not listed. `board_status` and `doctor` no longer say what the newest release is from a check older than an hour.
