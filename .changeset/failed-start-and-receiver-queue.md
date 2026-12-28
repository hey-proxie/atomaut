---
"atomaut": patch
---

`break-check` no longer crashes when a run whose scope could not start is ended later: there is nothing to kill then. A board start reads the webhook receiver's queue from the host file once, so an edit of the file in that moment cannot make it look for failed deliveries in a file named `null.seen`, and ask GitHub to send deliveries again that did arrive.
