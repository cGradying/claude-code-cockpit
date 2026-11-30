# desk

A planning sidebar for docs-first projects. `/desk` opens it.

It reads `docs/core/open-questions.md` and `docs/core/decisions.md`:

- **Specs:** the spec table with done ●, current ◐ and waiting ○ marks; click a spec to open it.
- **Open questions** by section, each with its recommendation (`[yes]` at the end of an item), folding.
- **Discuss** walks a section one question at a time; **Yes to N recs** accepts every recommendation in a section, as your own message.
- **Latest decisions** from the dated log.
- **Next round** and **Where are we?** send a prompt for the next grilling round or a short status.

It re-reads when Claude edits either file. Projects without `docs/core/` get a short note instead.
