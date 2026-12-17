---
"agent-org": patch
---

A run that waits on its own pull request to merge now has that pull request reviewed (HEY-155). A worker that writes `working` with a pull request it opened as a wait `until: merged` used to wait on a merge that could not come, since a `working` note is no result outcome and the board took no pull request for review from it. The run's wait watch now asks for the reviewer once the pull request's required checks are green, as for a ready pull request, and the reviewer's changes-requested verdict reaches the idle worker at once.
