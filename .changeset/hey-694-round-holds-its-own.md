---
"atomaut": patch
---

A round now holds only the pull request it is for: the run's other open pull requests keep their arming and their place in the merge queue unless the round pushes to them. A Decision holds those it names, and all of them when it names none. A pull request that is not approved is held once its round has lasted 3 minutes, or as soon as it is approved (HEY-694).
