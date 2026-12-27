---
"atomaut": minor
---

The commands `work:wake` and `spawn:cycles` are gone, with the code only they used. `work:wake` delivered the old row mode's orders; its tick was deleted before, and the board starts workers and reviewers. The settings `workers.ceoOneShot` and `workers.orchestratorOneShot` do nothing now; a host file that has them is still read.

`prompt:session` no longer queues an order that nothing would deliver. A busy liaison still gets its order from the queue, because the chat listener delivers it. For any other session that cannot take an order now, the command says the order was not sent, gives the text back and exits 1: run it again when the session is between tasks.
