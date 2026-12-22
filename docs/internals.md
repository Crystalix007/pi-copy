# pi-copy internals

How pi-copy works, its source layout, and how to develop or install it manually. For
configuration and troubleshooting see [reference.md](reference.md); for the short version
see the [README](../README.md).

## How it works

1. **Chord detection.** pi-copy listens to raw terminal input (`ctx.ui.onTerminalInput`)
   because pi 1.11 skips extension shortcuts that conflict with reserved built-ins such as
   `ctrl+k`. The first `Ctrl-K` "arms" the chord and shows a status hint ("press ctrl+k
   again to copy…"). A second tap within `PICOPY_WINDOW_MS` fires; a later tap starts a
   fresh arm cycle. A stale armed state never fires on its own, and the hint auto-clears
   after the window.
2. **Prefill.** `PICOPY_PREFILL` picks the initial buffer text before the editor opens:
   `lastAssistant`, `lastUser`, or `lastToolResult` read the active session branch;
   `editor` reads the current pi prompt; `none` opens empty.
3. **TTY handoff.** pi-copy writes the (possibly prefilled) tmp file, calls `tui.stop()`
   to release the terminal, spawns the editor with `stdio: "inherit"` (so the editor owns
   the TTY), then on exit calls `tui.start()` + `tui.requestRender(true)` to resume pi and
   force a full redraw. This mirrors pi's own built-in external-editor flow.
4. **Exit-code gate.** On exit `0` the buffer is read back and copied. On a non-zero exit
   the clipboard is left untouched (configurable via `PICOPY_REQUIRE_EXIT_ZERO=0`). A
   signal/crash exit (`null`) never copies. Exactly one trailing newline is stripped from
   the buffer before copying.
5. **Cross-platform clipboard write.** `clipboard-flow.ts` picks the right tool per
   platform, spawns it, writes the text to its stdin with no extra trailing newline, awaits
   exit, and emits the success/failure notification (including the platform install hint
   when the binary is missing).

## Architecture

The code intentionally splits **pure, unit-testable** decision logic from the **impure**
I/O seams:

| Module | Role | Purity |
| --- | --- | --- |
| `options.ts` | `readOptions` + `validateOptions` | pure |
| `chord.ts` | double-tap chord state machine | pure |
| `editor.ts` | `resolveEditorCmd` (`PICOPY_EDITOR` > `VISUAL` > `EDITOR`) | pure |
| `prefill.ts` | `extractPrefillFromEntries` | pure |
| `prefill.ts` | `resolvePrefill` (reads session branch / prompt text) | impure (ctx injected) |
| `clipboard.ts` | tool picker | pure |
| `clipboard.ts` | `copyToClipboard` writer | impure (deps injected) |
| `clipboard-flow.ts` | `installHint` | pure |
| `clipboard-flow.ts` | `copyAndNotify` (copy + notify) | impure (deps injected) |
| `handler.ts` | orchestrator: prefill, TTY handoff, exit gate, clipboard flow | impure |
| `index.ts` | factory: read options, validate env, terminal-input chord + `/picopy` | impure |

All `time`, `spawn`, `fs`, and `which` dependencies are injectable, so the impure seams are
exercised by tests with fakes.

## Source layout

```text
src/
  index.ts          # impure factory: read options, validate env, terminal-input chord + /picopy
  options.ts        # PURE: readOptions + validateOptions
  chord.ts          # PURE: double-tap chord state machine
  editor.ts         # PURE: resolveEditorCmd (PICOPY_EDITOR > VISUAL > EDITOR)
  prefill.ts        # PURE entry extraction + resolvePrefill (session branch / prompt)
  clipboard.ts      # PURE picker + IMPURE writer (deps injected)
  clipboard-flow.ts # PURE installHint + IMPURE copyAndNotify (deps injected)
  handler.ts        # IMPURE orchestrator: prefill, TTY handoff, exit gate, clipboard flow
test/
  ...corresponding unit tests; handler tests inject fake tui/spawn/fs
```

## Development

```sh
npm install
npm run typecheck   # tsc --noEmit (strict)
npm test            # vitest run
```

Load the in-tree source directly while iterating — no build step, since pi transpiles
TypeScript on the fly via [jiti](https://github.com/unjs/jiti):

```sh
pi -e ./src/index.ts
```

## Manual & dev install

`pi install git:…` (see the [README](../README.md#install)) is the recommended path for
end users. The two options below are for working on a local clone. **Pick one method** —
mixing `pi install` with a manual install will load pi-copy twice (duplicate chord
listeners, `/picopy` becoming `/picopy:1`).

### Option A — symlink into `~/.pi/agent/extensions/`

```sh
mkdir -p ~/.pi/agent/extensions
ln -s "$PWD/src" ~/.pi/agent/extensions/pi-copy
```

pi discovers a subdirectory containing `index.ts` automatically, so
`~/.pi/agent/extensions/pi-copy/index.ts` is picked up at startup. Reload with `/reload`.

### Option B — reference the repo path from `settings.json`

Add the source directory to the `extensions` array in `~/.pi/agent/settings.json` (or the
project-local `.pi/settings.json`):

```json
{
  "extensions": [
    "/absolute/path/to/pi-copy/src"
  ]
}
```

This is the most convenient layout while developing — edit a file, restart pi, done.

> `pi install` writes the separate **`packages`** array (and clones the repo under
> `~/.pi/agent/git/…`), whereas Options A/B use the `extensions` array / discovery dir
> with your live source. They are distinct mechanisms — use only one.
