---
"agent-org": patch
---

A run that reads Awaiting review now names the review or red check it waits on, whether its outcome is `reviewed` or `ready-pr` (HEY-105). `ticket:card` and the Runs page show `review: none yet at <head>`, `changes requested at <head>`, `checks red: <name>` or `not read yet` first, before the critical-path line. A draft waiting for its Approve is not told it lacks a review.
