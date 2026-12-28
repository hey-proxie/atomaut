---
"atomaut": patch
---

`acceptanceSourceOfThisPullRequest` takes the pull request's author as text again. A release of 25 December had changed it to an object, so a project that passes the text lost the author, and a Dependabot pull request without an acceptance file was refused.
