// Copyright 2026 Anthropic PBC
// SPDX-License-Identifier: Apache-2.0
//
// Replay Theater: records the file edits Claude makes in a turn, then lets you
// step through them in a pane, one diff at a time.
//
// Claude Code 2.1.280 function hooks. Load with --plugin-dir.

// cockpit patch: the cockpit's Monokai-green palette (same values as cockpit/hooks/ink.ts), no border box.
const DARK = { bg: "#1e1f1c", surface: "#272822", raised: "#32332c", border: "#3e3d32", fg: "#f8f8f2", muted: "#b4b09a", faint: "#75715e", accent: "#a6e22e", good: "#a6e22e", hot: "#f92672", info: "#66d9ef" };
const LIGHT = { bg: "#f4f3ec", surface: "#f9f8f3", raised: "#ecebe2", border: "#dad7c9", fg: "#272822", muted: "#55524a", faint: "#8a8672", accent: "#4d7c0f", good: "#4d7c0f", hot: "#c2185b", info: "#0b7285" };
async function inkOf($) {
  const rows = await $.config.list().catch(() => []);
  return String(rows.find(r => r.key === "theme")?.value ?? "dark").includes("light") ? LIGHT : DARK;
}
const playSvg = (c) => `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16"><path d="M4.5 3.2v9.6L12.6 8z" fill="${c}"/></svg>`;
const PANE_ID = "replay-theater";
const MAX_DIFF_LINES = 12;
const MAX_LCS_LINES = 400;
const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit"]);

// Module state. `pending` fills during a turn; `replay` is the last finished
// turn's steps, the ones the pane shows.
const state = { pending: [], replay: [], index: 0, isOpen: false, inBand: false, turns: 0 };

function relPath(cwd, path) {
  if (!path) return "(unknown file)";
  if (cwd && path.startsWith(cwd + "/")) return path.slice(cwd.length + 1);
  return path;
}

function splitLines(text) {
  if (text === undefined || text === null || text === "") return [];
  const lines = String(text).split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

// A line diff. Small inputs get an LCS diff, so unchanged lines show as
// context; large ones fall back to all-removed then all-added.
function diffLines(oldText, newText) {
  const a = splitLines(oldText);
  const b = splitLines(newText);
  if (a.length > MAX_LCS_LINES || b.length > MAX_LCS_LINES) {
    return [...a.map((t) => ({ op: "-", t })), ...b.map((t) => ({ op: "+", t }))];
  }
  const n = a.length, m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ op: " ", t: a[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ op: "-", t: a[i++] });
    else out.push({ op: "+", t: b[j++] });
  }
  while (i < n) out.push({ op: "-", t: a[i++] });
  while (j < m) out.push({ op: "+", t: b[j++] });
  return trimContext(out);
}

// Keep one line of context around each change, so a long file's Write shows
// the changed lines, not the whole file.
function trimContext(lines) {
  if (!lines.some((l) => l.op !== " ")) return lines.slice(0, MAX_DIFF_LINES);
  const keep = lines.map((l, k) =>
    l.op !== " " || lines[k - 1]?.op && lines[k - 1].op !== " " || lines[k + 1]?.op && lines[k + 1].op !== " ");
  const out = [];
  let skipped = false;
  lines.forEach((l, k) => {
    if (keep[k]) { if (skipped && out.length) out.push({ op: "~", t: "⋯" }); out.push(l); skipped = false; }
    else skipped = true;
  });
  return out;
}

function countChanges(diff) {
  let add = 0, del = 0;
  for (const l of diff) { if (l.op === "+") add++; else if (l.op === "-") del++; }
  return { add, del };
}

// Turns one tool call into one or more steps.
async function stepsFor($, e) {
  let cwd = "";
  try { cwd = await $.session.cwd(); } catch { /* keep the full path */ }
  const file = relPath(cwd, e.file_path);
  if (e.tool === "Edit") {
    return [{ tool: "Edit", file, diff: diffLines(e.old_string, e.new_string), note: e.replace_all ? "replace all" : "" }];
  }
  if (e.tool === "MultiEdit" && Array.isArray(e.edits)) {
    return e.edits.map((ed, k) => ({
      tool: "MultiEdit", file, diff: diffLines(ed.old_string, ed.new_string), note: `edit ${k + 1} of ${e.edits.length}`,
    }));
  }
  if (e.tool === "Write") {
    let before = "";
    let isNew = true;
    try {
      if (e.file_path && (await $.fs.exists(e.file_path))) {
        before = await $.fs.read(e.file_path);
        isNew = false;
      }
    } catch { /* unreadable: show it as a new file */ }
    return [{ tool: "Write", file, diff: diffLines(before, e.content), note: isNew ? "new file" : "rewrite" }];
  }
  return [];
}

function hintText() {
  const n = state.replay.length;
  return `${n} edit${n === 1 ? "" : "s"} to replay`;
}
// The files the last turn touched, shortest form: "band.tsx, panel.tsx +2".
function hintFiles() {
  const names = [...new Set(state.replay.map(s => String(s.file).split("/").pop()))];
  return names.length <= 2 ? names.join(", ") : `${names.slice(0, 2).join(", ")} +${names.length - 2}`;
}

async function openReplay($) {
  if (!state.replay.length) return false;
  state.index = 0;
  state.isOpen = true;
  // The pane only takes the keyboard while nothing else holds it. Hide the
  // band first (it held the keys if its button was pressed), then open.
  $.ui.invalidate("ui.render");
  await $.clock.sleep(200);
  const rows = Math.min(MAX_DIFF_LINES + 8, 22);
  const placed = await $.ui.open({ id: PANE_ID, title: "Replay Theater", focus: true, closeOnEscape: true, rows, columns: 58 });
  // No room for a pane (a narrow terminal): draw the replay in the band.
  state.inBand = placed?.isPlaced === false;
  $.ui.invalidate("ui.render");
  return true;
}

// The replay view: one step at a time. Drawn in the Pane, or in the band
// above the prompt when the surface can't place a pane.
async function replayView($, e, inBand) {
    const ui = $.ui.resolve(e);
    const { Box, Text, Button } = ui;
    const Svg = e.surface !== "terminal" && "Svg" in ui ? ui.Svg : null;
    const ink = await inkOf($);
    const props = e.props || e;
    const maxDiff = inBand ? Math.max(3, Math.min(MAX_DIFF_LINES, (props.maxRows || 20) - 7)) : MAX_DIFF_LINES;
    const total = state.replay.length;
    if (!total) return Text({ color: ink.muted, children: "No edits to replay." });
    const k = Math.max(0, Math.min(state.index, total - 1));
    const step = state.replay[k];
    const width = Math.max(40, (props.bodyColumns || 100) - 6);
    const { add, del } = countChanges(step.diff);
    const shown = step.diff.slice(0, maxDiff);

    const diffRows = shown.map((l, n) => {
      const color = l.op === "+" ? ink.good : l.op === "-" ? ink.hot : ink.faint;
      const line = `${l.op === "~" ? " " : l.op} ${l.t}`.slice(0, width);
      return Text({ key: `d${n}`, color, mono: true, size: "footnote", wrap: "truncate-end", backgroundColor: l.op === "+" ? undefined : undefined, children: line });
    });
    if (step.diff.length > maxDiff) diffRows.push(Text({ key: "more", color: ink.faint, size: "footnote", children: `  … ${step.diff.length - maxDiff} more lines` }));
    if (!shown.length) diffRows.push(Text({ key: "empty", color: ink.faint, size: "footnote", children: "  (no line changes)" }));

    // The step list: one chip per step, the current one filled.
    const strip = state.replay.map((s, n) =>
      Text({ key: `s${n}`, weight: "semibold", color: n === k ? ink.bg : ink.muted, backgroundColor: n === k ? ink.accent : ink.raised, children: ` ${n + 1} ` }));

    const go = (to) => { state.index = Math.max(0, Math.min(to, total - 1)); $.ui.invalidate("ui.render"); };
    const close = () => {
      state.isOpen = false;
      if (!state.inBand) $.ui.close({ id: PANE_ID });
      state.inBand = false;
      $.ui.invalidate("ui.render");
    };

    return Box({
      flexDirection: "column", paddingX: inBand ? 1 : 2, paddingY: inBand ? 0 : 1, gap: 1, backgroundColor: inBand ? undefined : ink.bg, flexGrow: 1,
      children: [
        Box({ flexDirection: "row", alignItems: "center", gap: 1, children: [
          Svg ? Svg({ source: playSvg(ink.accent).replace('width="14" height="14"', 'width="20" height="20"'), alt: "", width: 20, height: 20 }) : null,
          Text({ size: inBand ? "body" : "title", weight: "semibold", color: ink.fg, children: "Replay" }),
          Box({ flexGrow: 1 }),
          Text({ size: "caption", color: ink.faint, tabular: true, children: `step ${k + 1} of ${total}` }),
        ].filter(Boolean) }),
        Box({ flexDirection: "row", columnGap: 1, flexWrap: "wrap", children: strip }),
        Box({ flexDirection: "column", gap: 1, borderStyle: "round", borderColor: ink.border, backgroundColor: ink.surface, paddingX: 2, paddingY: 1, children: [
          Text({ weight: "semibold", color: ink.fg, wrap: "truncate-start", children: step.file }),
          Box({ flexDirection: "row", gap: 2, children: [
            Text({ size: "footnote", color: ink.muted, children: `${step.tool}${step.note ? " · " + step.note : ""}` }),
            Text({ size: "footnote", weight: "semibold", color: ink.good, tabular: true, children: `+${add}` }),
            Text({ size: "footnote", weight: "semibold", color: ink.hot, tabular: true, children: `-${del}` }),
          ] }),
          Box({ flexDirection: "column", children: diffRows }),
        ] }),
        Box({ flexDirection: "row", gap: 1, flexWrap: "wrap", children: [
          Button({ key: "prev", label: "Previous", variant: "secondary", hotkey: "p", onPress: () => go(k - 1) }),
          Button({ key: "next", label: "Next", variant: "primary", hotkey: "n", autoFocus: true, onPress: () => go(k + 1) }),
          Button({ key: "close", label: "Close", variant: "secondary", hotkey: "c", onPress: close }),
        ] }),
      ],
    });
}

export function register(on, options) {
  // Slash command: /replay opens the pane.
  on("session.start", async ($, e, next) => {
    const r = await next(e);
    await $.command.register({ name: "replay", description: "Replay Theater: step through the last turn's file edits" });
    return r;
  });

  on("command.run", { command: "replay" }, async ($, e) => {
    const opened = await openReplay($);
    return { text: opened ? `Replay Theater: ${state.replay.length} edits` : "Replay Theater: no edits in the last turn." };
  });

  // Record each edit, then let it run. Never blocks the call.
  on("tool.call", async ($, e, next) => {
    if (EDIT_TOOLS.has(e.tool)) {
      try {
        const steps = await stepsFor($, e);
        state.pending.push(...steps);
      } catch { /* recording must never stop the edit */ }
    }
    return next(e);
  });

  on("turn.start", ($, e, next) => {
    if (!e.agentId) state.pending = [];
    return next(e);
  });

  // At the end of a main-loop turn, the pending edits become the replay.
  on("turn.complete", async ($, e, next) => {
    const r = await next(e);
    if (e.agentId || !state.pending.length) return r;
    state.replay = state.pending;
    state.pending = [];
    state.index = 0;
    state.turns++;
    $.ui.invalidate("ui.render");
    return r;
  });

  // The band above the prompt: the hint and a button that opens the pane.
  // cockpit patch: stack above whatever other plugins draw in this slot instead of replacing it.
  on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
    const below = await next(e);
    const ui = $.ui.resolve(e);
    const { Box, Text, Button } = ui;
    const Svg = e.surface !== "terminal" && "Svg" in ui ? ui.Svg : null;
    const stack = (mine) => Box({ flexDirection: "column", children: [mine, below].filter(Boolean) });
    if (state.isOpen && state.inBand) return stack(await replayView($, e, true));
    if (!state.replay.length || state.isOpen) return below;
    const ink = await inkOf($);
    // One row: a green play mark, how many edits, which files, and a button that opens the replay.
    // cockpit patch: on desktop the button is quiet accent text at the row's right end, like the
    // cockpit's page buttons; the terminal keeps its hotkey chip.
    const open = Svg
      ? Button({ key: "open-replay", plain: true, onPress: () => openReplay($),
          children: Text({ size: "footnote", weight: "semibold", color: ink.accent, children: "Replay" }) })
      : Button({ key: "open-replay", plain: true, hotkey: "r", onPress: () => openReplay($),
          children: Text({ weight: "semibold", color: ink.bg, backgroundColor: ink.accent, children: " Replay " }) });
    return stack(Box({
      flexDirection: "row", alignItems: "center", gap: 1,
      children: [
        Svg ? Svg({ source: playSvg(ink.accent), alt: "", width: 14, height: 14 }) : Text({ color: ink.accent, children: "▶" }),
        Text({ size: "footnote", weight: "semibold", color: ink.fg, children: hintText() }),
        Box({ flexShrink: 1, minWidth: 8, children: Text({ size: "footnote", color: ink.faint, wrap: "truncate-end", children: hintFiles() }) }),
        Svg ? Box({ flexGrow: 1 }) : Box({ width: 1 }),
        open,
      ],
    }));
  });

  // The pane.
  on("ui.render", { component: "Pane" }, async ($, e, next) => {
    if (e.requestId !== PANE_ID) return next(e);
    return replayView($, e, false);
  });

  // The person closed the pane (Escape): keep our flag in step.
  on("ui.close", ($, e, next) => {
    if (e.id === PANE_ID || e.requestId === PANE_ID) state.isOpen = false;
    $.ui.invalidate("ui.render");
    return next(e);
  });
}
