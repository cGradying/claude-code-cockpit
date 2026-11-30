# atlas

A graph of your project's files in the side panel. `/atlas` opens it.

- **One map from two indexes.** Doc links come from graphify (`graphify-out/graph.json`), code links and symbols from codegraph (`.codegraph/codegraph.db`, read with `sqlite3 -readonly`). Either one is enough.
- **Two views.** Graph: an Obsidian-style map that blooms out and settles, nodes sized by links and coloured by folder, soft glows behind each folder, lights travelling the links that matter; hover a node to light its neighbours and fade the rest. Constellation: files round the rim by folder, the folder tree inside, links bundled through it (hierarchical edge bundling), drawn in behind a radar sweep.
- **Lit by this session.** Files Claude read get a green ring, files it edited a pink one.
- **Find** a file or a heading, click a hub or a result to select it, **Focus** to see only its neighbours on a ring, **Explain** to ask Claude what it is and what breaks if it changes, **Open** to open it.
- Shows when graphify is behind `HEAD` or codegraph has pending changes, with **Rebuild graphify** and **Sync codegraph** buttons.

The desktop app and VS Code draw the graph; the terminal shows the lists. Nothing is sent anywhere: it reads local files and runs `git`, `sqlite3`, `graphify` and `codegraph` on your machine.
