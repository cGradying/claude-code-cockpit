# Changelog

## gauge 0.5.0

- **The usage bar in every chat.** In the desktop app, each new chat opens Gauge as a small widget by itself, now with the 5-hour and weekly limits (with time to reset) beside the context, cost and cache. Drag the widget to the top edge of the chat and it lays out as one thin bar: `Context 16% · 5h 42% · 2h 10m · Week 71% · $3.20 · cache 42 min left`. Limits turn amber at 60% and red at 85%.
- **`/gauge bar off`** stops new chats from opening it; **`/gauge bar`** turns it back on and opens it now. The choice is kept across sessions.

## 0.18.0

- **One limits gauge.** The 5-hour and weekly limits share one gauge: a small two-row bar (5h on top, week beneath) and `5h 72% · wk 40%`, each figure in its own tone. It appears once either passes 60%, and then shows both. The terminal shows the same as one text group.

## 0.17.0

- **"no repo" instead of a blank.** Outside a git repository the code slot says `no repo` (and `detached` on a detached HEAD) instead of sitting empty.
- **The flow capsule opens once.** It used to replay its opening on every step, shrinking and re-growing; now it opens when a flow starts and only the fill grows on each step.
- **Different motions.** A running flow's fill carries drifting stripes; a flow still planning shows a comet crossing the empty capsule; a finished one flashes twice. An agent that reports steps grows its bar to the new step and a gloss runs along it. Agents without steps each get one of four idle motions (bounce, comet, breathing dots, drifting stripes), picked by the agent so neighbours differ, each with its own phase. While a turn runs, the cache ring's arc orbits. In the terminal each agent steps through its own spinner. All of it stops under reduced motion.

## 0.16.0

- **Running agents in the bar.** Each running subagent gets its own line under the gauges, up to three: a small bar of its reported steps (or a slow sweep when it reports none, still under reduced motion), its type, its task and step note, `2/4`, and how long it has run, ticking each second. More than three adds a "+N more running" button that opens the agents panel. Finished agents stay in the panel only. The terminal shows the same as text lines.

## 0.15.0

- **The band, redrawn for the desktop app.** No card inside the app's own panel: the bar's border and fill are gone. Every row starts with a 14px mark in one column (branch, cache ring, Replay's play mark), so the text lines up. The first row is the code status with **Gauge · Agents · Git · Mods** at its right end as quiet text buttons, without hotkey badges. The second row is the gauges, spaced as groups: cache, context, flow, then limits. Continue and Compact are the only accent buttons.
- **Replay's row matches.** On desktop its button is accent text at the row's right end instead of a green block. The terminal keeps its hotkey chips.

## 0.14.0

- **One bar on desktop.** The chips moved into the bar: the top row is the branch, ahead/behind, changes, PR and repo, with **Gauge · Agents · Git · Mods** at its right end. The row under it is the gauges: cache, context, flow and limits. Other mods' rows (Replay) sit under the bar. The `│` separator is gone, so nothing is left stranded at the end of a row when it wraps.
- **Agents beside Gauge.** An **Agents** chip (hotkey `a`) opens the agents panel, and shows how many are running (`Agents 2`).
- The terminal keeps its one-line layout, with the Agents chip in its chip row.

## 0.13.0

- **The flow sits beside the context, always.** The bar's second group reads cache, context, then the savvy-flow capsule. With nothing running it is a short empty capsule and "No flow". When a flow starts the capsule opens to full width, its fill slides as steps land ("3/7 steps", then the title), and a finished flow stays full and green for 90 seconds. The motion is CSS inside the drawing and stops when the system asks for less motion.
- **Desktop and terminal each get their own layout.** The desktop app draws capsules and rings in the rounded bar. The terminal draws one dense line: cache, a text bar for the context, a text bar for the flow, then limits, with one separator between groups.
- **Tighter bar.** Groups sit two columns apart instead of three, and the percent now comes before the token count.

## 0.12.0

- **Task steps in the bar.** While a `/savvy-flow` runs, the bar gets a line with a green steps bar, the task title and how far along it is (`3/7 steps`, or planning / designing), plus an **N agents** chip that opens the agents panel. savvy-progress no longer draws its own row above the prompt, so there is one bar, not two. The line goes away when the flow finishes.

## 0.11.1

- **A tighter button row** under the bar: chips have one space of padding instead of two, one column between them, and the Replay hint and its chip sit closer, so the row fits on one line in a narrower window.

## 0.11.0

- **Every right-side page in one look.** Replay, Git, the agents panel and the file tree now use the same Monokai-green palette as Desk, Atlas, Gauge and the bar, in light and dark.
- **Replay**: the hint row is a green play mark, "N edits to replay", the files the turn touched, and a green Replay chip that sits beside the bar's buttons. Its page has a header, step chips, the diff in a rounded card with mono lines in green and pink, and Previous / Next / Close buttons. A render test now covers both.
- **Git page**: a branch icon header, the branch in a green card, Changes, Graph, Pull requests and Worktrees as rounded cards, file letters and checks in Monokai colours, native buttons that wrap.
- **Agents panel**: a header with an icon, agents as cards, progress in green on a dark track, running / done / failed in blue / green / pink.
- **File tree**: Monokai colours for names, git letters and line counts, a green cursor row; an Omarchy theme on the machine still wins, and the terminal keeps its own background.

## 0.10.3

- **Buttons beside the replay row.** Gauge, Git, Mods (and Compact when due) moved out of the bar to the row below it, right-aligned beside what other mods draw there, such as replay's hint. The bar keeps the branch, changes, repo, cache and context, with wider gaps between groups and between chips.

## 0.10.2

- **The band's buttons no longer spill over its border.** The app's native buttons are taller than a row of the band, so when they wrapped to a second line they overlapped the bar's edge. They are now one-row text chips (Compact and Continue in green, the rest on a raised grey), so the bar always holds them, wrapped or not.

## 0.10.1

- **A tighter status bar.** One row that wraps: branch (with a branch icon), ahead/behind, changes, the repo as a short `owner/repo` link, then the cache ring, a slim context bar with the tokens and percent beside it, and the buttons pushed to the right. The next task gets its own line only when there is one, with Continue beside it; "nothing queued" is gone.
- Links show their label instead of the full URL.

## 0.10.0

- **Floating widgets.** `/desk float`, `/atlas float`, `/gauge float` and `/git float` open a page as a small widget over the chat (desktop app) instead of a side-panel tab, each drawn as a glance: Desk shows the spec track and what is next, Atlas a constellation thumbnail, Gauge a small ring with the cache and turns left. New **`/pulse`**: a floating glance with the branch, ahead/behind, changes, PR checks, cache ring and context. Cockpit's cards have Float buttons.
- **No more clipped buttons.** Cockpit's cards put their buttons on their own wrapping row under the name; the band's buttons wrap instead of running off the edge, and drop to their own row on narrow windows; Gauge's figures and Desk's section counts stay on screen by truncating the label.
- Built as four parallel workers, one per mod, each with render tests for its widget.

## 0.9.0

- **Monokai green, for the whole app.** Cockpit sets a look through the app's theme: Monokai's ground and text, its green as the accent, its pink, orange, yellow and purple for code and states, green-tinted bubbles for your messages and rounded tool rows. `/look off` hands the app its own colours back; `/look on` brings Monokai back. The mods' pages use the same palette.
- **The band is a status bar.** Branch, `↑ahead ↓behind`, `±changes`, the branch's pull request with a checks dot, a GitHub link, then the cache ring and context capsule, the next task and the buttons. Git is re-read every 30 seconds and `gh` every 3 minutes.
- The capsule's tick sits where auto-compaction really runs, read from the session, not at a fixed 70%.
- Review fixes: Gauge no longer asks for a breakdown forever when none comes; Atlas draws the largest budget that fits the engine's limit and keeps selected and lit files; a newly lit file no longer reshuffles the map; ring arcs no longer flash before drawing in; subagent turns no longer reset Gauge's cache clock; root files share one group in the constellation; the working ring is the accent colour; the band's old second palette is gone.

## 0.8.0

- **One look across the mods**: a graphite ground, one violet accent, soft pastels for folders and categories, real type sizes, native buttons, rounded cards, and drawn icons in place of text glyphs. It follows the app's light theme.
- **Cockpit is now a mod manager.** Its page lists every mod as a card (Pages: Desk, Atlas, Gauge, Git, File tree, Agents, Replay; Helpers: Polish, Reflect, Keep-warm, Skin) and opens each on its own page. The numbers it used to hold moved: cache, context, limits and cost to Gauge, next tasks to Desk.
- **The band** draws the prompt cache as a ring that empties over the hour and the context as a capsule with a tick where compacting is due. Buttons: Compact, Continue, Gauge, Git, Mods. The terminal keeps the text line.
- **Atlas 0.2**: an animated Obsidian-style graph (nodes bloom out and settle, soft folder glows, a dust field, lights travelling the links that matter; hover a node to light its neighbours and fade the rest) and a new **Constellation** view: files round the rim by folder, the folder tree inside, links bundled through it, drawn in behind a radar sweep.
- **Gauge 0.2**: the window as a segmented ring that draws itself in, a per-turn area chart with the compaction line, prompt cache, plan limits with resets, session cost, and advice cards.
- **Desk 0.2**: the specs as stations on a line with the current one pulsing, a Now card with Next round, folding question cards with "Yes to all", next tasks from `.claude/NEXT.md`, latest decisions.
- Render tests for Atlas, Gauge and Desk on desktop and terminal; the cockpit tests describe the manager.

## 0.7.0

- **New plugin `atlas`: a graph of your files.** `/atlas` draws every file as a pixel square, coloured by folder and sized by links, from graphify's doc graph and codegraph's code index together. Files Claude read or edited this session get a green or pink ring. Find a file or heading, select it to see its links, headings and symbols, Focus on its neighbours, or press Explain. Warns when graphify is behind `HEAD` or codegraph has pending changes, with rebuild buttons.
- **New plugin `gauge`: what fills the context window.** `/gauge` shows the `/context` grid as pixel squares, each category, the heaviest memory files, MCP servers, skills and agents, a line of the context after every turn with the growth per turn and turns left before compaction, and advice only when a number crosses a line.
- **New plugin `desk`: a planning sidebar.** `/desk` reads `docs/core/open-questions.md` and `decisions.md`: spec status, open questions by section with their recommendations, latest decisions, and one-press Next round, Where are we?, Discuss and Yes to recs.
- The Cockpit panel's Mods list has Desk, Atlas and Gauge rows; cockpit now depends on all three.

## 0.6.0

- **New plugin `polish`: clean up dictated prompts with Haiku.** A prompt that reads like dictation (fillers, a stuttered word, spoken punctuation, one long run-on) is sent to Haiku, which drops the ums and false starts, keeps only your final version when you corrected yourself, turns "slash filetree" into `/filetree`, and spells your jargon the way you do. Claude receives the cleaned text plus your raw words as a hidden note. If the answer looks wrong, your words go through untouched. It learns your vocabulary from what you type (`/polish vocab`), and you can teach it mishearings (`/polish say pupsis portal = PUPSISPortal`). Commands: `/polish auto|always|off`, `send|review`, `add`, `say`, `forget`, `vocab`, `last`, `test`.
- The Cockpit panel's Mods list has a Polish row (Auto, Always, Off).
- cockpit now depends on `polish`, so installing cockpit installs it.

## 0.5.1

- **Git panel redesigned like VS Code's Source Control**: a green status bar with the branch and `↑ahead ↓behind`, a commit message box (Enter commits everything with exactly that message), a Changes list with VS Code's letters (`M` modified, `A` added, `D` deleted, `U` new, `R` renamed), a Graph of the last 12 commits with short times and one ref each, and folding sections with square counts. Your folds are remembered. The worktree list marks the one you are in.
- Long commit subjects and branch names are cut with an ellipsis instead of wrapping.

## 0.5.0

- **Git panel**: `/git` or the `[ Git ]` button on the band opens a second panel. It shows the branch (clean or how many staged, changed and new files, ahead and behind), your open pull requests with stacked ones indented in merge order and a checks mark each, the worktrees with the merged ones flagged, and a Tidy up button for what already landed. Buttons (Commit, Push, Open PR, Sync, Merge, Tidy up) send a prompt to Claude, so you see every command and the permission prompts still apply. The panel itself only reads (`git`, and `gh` for pull requests).
- **Pixel look**: controls are text, `[ Continue ]`, not rounded buttons; the panel header is a pixel-art prompt mark with a block cursor; bars are square. The desktop still draws its own window, sidebar and message bubbles, which a mod cannot restyle.
- **Skins go square and pixel**: cards and labels have square corners and crisp edges, the tool icons are 8 by 8 pixel bitmaps, and the spinners are stepped blocks instead of circles and arcs. This applies to every skin.
- The old hot-reload test copy that doubled the band is removed.

## 0.4.0

- **`/skin monokai`**: a new built-in skin in the Monokai palette (green user lines, cyan reads, orange writes, yellow runs, purple searches, pink web and errors). It restyles the transcript's tool rows, diffs, tables and code cards; it does not change the app's window chrome.

- **Monokai green theme.** Dark: Monokai's green, yellow, pink and cyan on `#272822`. Light: deeper versions of the same hues. The band and panel both use it (it was clay orange).
- **Mods section in the Cockpit panel.** Press a button to open the agents panel, file tree or replay, set a skin, turn reflect on or off, or arm and stop keep-warm.
- **New SVG header** in the panel (a prompt mark and the name), drawn from the palette. On the desktop only. It now carries the `xmlns` namespace, which the first SVG band was missing.

- savvy-progress `1.2.0+cockpit.2`: the progress bar and the agents panel were SVG and showed blank in the desktop app. They now use Claude's own text. The bar still appears only once a flow reports progress; `/agents-info` opens the panel any time.

## 0.3.0

- **The band is native.** The SVG card (which rendered blank in the desktop app and caused the white edge, flash and shrinking) is gone. The band is one row of Claude's own text and buttons: cache countdown, context, the next task, Continue and Details. Limits appear on it only past 60%; 9router only when it stops answering.
- **New Cockpit panel**, opened with Details or `/cockpit`: prompt cache, context, plan limits with reset times, cost, the next five tasks, and the project shortcuts, with solid percent bars that follow the app theme. Replaces the More / Back toggle.
- filetree: new `autoOpen` setting, default `off`. The tree opens with `/filetree` instead of docking itself at every session start.
- replay-theater and savvy-progress use the cockpit accent colour; replay-theater's border box is removed.
- Fixed in passing: the cockpit state contract (`tasks` added, `quickOpen` removed).

## 0.2.0 (first public release)

- **cockpit**: one-line band above the prompt (cache countdown ring, context, 5-hour and weekly limits, cost, 9router dot, next task); Continue, What's next?, More and Compact buttons; `/next`; project shortcuts from `.claude/quick.json`; guards (no Claude credit lines in shell commands, pasted API keys held once, design nudge); the `cockpit:help` skill.
- Bundles seven community mods as dependencies, at pinned commits, patched to start quiet: replay-theater, blast-radius, savvy-progress, cache-tax, claude-reflect (`reflect-mod`), filetree, skins. See `THIRD_PARTY_NOTICES.md`.
- cache-tax: new `guard` (default `warn`) and `autoWarm` (default `off`) settings.
- claude-reflect starts paused. skins starts off with its own band off.
- replay-theater, blast-radius and savvy-progress now stack their band above other plugins' instead of replacing them.
- Compact starts from a timer so releasing the click does not cancel it.
- terminal-browser was considered and left out.
