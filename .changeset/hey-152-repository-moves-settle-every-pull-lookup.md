---
"agent-org": patch
---

After a repository is transferred, the board still finds a pull request a run recorded under the old name (HEY-152). The board now records which repositories moved (`queue.repoMoves`), learned from each clone's origin and from the repositories the queue's pull requests name, and keeps the record after the clone's origin is repointed. `heldBy` compares through it, so the stalls sweep, approval coverage and the reviewer find the run that holds a pull request under either name, and the old addresses in the queue and in the reviewer's memory are rewritten, so a head already reviewed keeps its look, plan and decisions.
