---
"atomaut": patch
---

`pr:open edit` without `--repo` edits the pull request of the repository the checkout it is run in belongs to, not of the project's first one (HEY-593). A number that is another branch's pull request is refused, naming this branch's own, and a directory whose `origin` names no GitHub repository is refused with what to do.
