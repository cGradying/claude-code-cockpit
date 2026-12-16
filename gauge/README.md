# gauge

What fills the context window, in the side panel. `/gauge` opens it.

**The usage bar.** In the desktop app every new chat opens Gauge as a small widget with the context, 5-hour and weekly limits, cost and cache. Drag it to the top edge of the chat to dock it there as one thin bar. `/gauge bar off` stops it opening in new chats, `/gauge bar` turns it back on.

- The window as a segmented ring, one arc per category (hover an arc for its tokens), with a tick where auto-compaction runs.
- A line of the context after every turn, the average growth per turn, and about how many turns are left before auto-compaction.
- The heaviest memory files, MCP servers (loaded vs deferred tools), skills, commands and agent listings.
- **Worth doing:** advice only when a number crosses a line, such as MCP tools over 12k or CLAUDE.md and memory over 8k.
- **Refresh** estimates locally for free. **Exact count** asks the API to count each tool and memory file, as `/context` does. **Compact** keeps the plan, open questions and decisions.
