---
"atomaut": patch
---

A feedback round that ends on a worker's "Disputes a decision:" or "Plan cannot be met:" reply is raised as a decision to make (`contradicts`), quoting the line and linking the comment, and is no longer reported as "no new push and no reply" (HEY-245). The cause: on a host whose roles are separate GitHub Apps the board counted replies by its own scheduler account and never by the workers' App, so no worker reply counted. `replyAuthorsOf` now includes the workers' App login (`workersAppLogin`), which also restores the re-review a reply starts and the contested stand-off on such hosts.
