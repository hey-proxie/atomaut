---
"atomaut": minor
---

The board clones only the repositories you picked. It no longer clones the rest of your organisation by itself, nor a repository a plan or a worker names: that ticket comes to you, naming the repository and how to allow it (`atomaut onboard`, or `tickets.cloneOrganisation`). To keep the old behaviour set `tickets.cloneOrganisation` to true in the host file; onboard now asks. Clones you already have stay.
