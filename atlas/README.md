# atlas

A graph of your project's files in the side panel. `/atlas` opens it.

- **One map from two indexes.** Doc links come from graphify (`graphify-out/graph.json`), code links and symbols from codegraph (`.codegraph/codegraph.db`, read with `sqlite3 -readonly`). Either one is enough.
- **Pixel squares, coloured by folder, sized by links.** Dashed lines are doc links, solid lines code links. Files with no links sit in a strip along the bottom.
- **Lit by this session.** Files Claude read get a green ring, files it edited a pink one.
- **Find** a file or a heading, click a hub or a result to select it, **Focus** to see only its neighbours on a ring, **Explain** to ask Claude what it is and what breaks if it changes, **Open** to open it.
- Shows when graphify is behind `HEAD` or codegraph has pending changes, with **Rebuild graphify** and **Sync codegraph** buttons.

The desktop app and VS Code draw the graph; the terminal shows the lists. Nothing is sent anywhere: it reads local files and runs `git`, `sqlite3`, `graphify` and `codegraph` on your machine.
