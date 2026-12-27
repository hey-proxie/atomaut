---
"atomaut": minor
---

An After-merge check whose change merged into another repository starts as soon as a release of that repository holds it, instead of after a fixed hour. A repository that publishes releases waits for one however long that takes; one without releases, or a read that fails, keeps the hour. Code host contract 5.11 adds the optional `readReleasesHolding`.
