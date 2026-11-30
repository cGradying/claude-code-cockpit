# gauge

What fills the context window, in the side panel. `/gauge` opens it.

- The `/context` grid as pixel squares (hover one for its category and tokens), with each category listed.
- A line of the context after every turn, the average growth per turn, and about how many turns are left before auto-compaction.
- The heaviest memory files, MCP servers (loaded vs deferred tools), skills, commands and agent listings.
- **Worth doing:** advice only when a number crosses a line, such as MCP tools over 12k or CLAUDE.md and memory over 8k.
- **Refresh** estimates locally for free. **Exact count** asks the API to count each tool and memory file, as `/context` does. **Compact** keeps the plan, open questions and decisions.
