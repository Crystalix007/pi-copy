import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { matchesKey, type KeyId } from "@earendil-works/pi-tui";
import { createChord } from "./chord.js";
import { runCopyToClipboard } from "./handler.js";
import { readOptions, validateOptions } from "./options.js";

export default function piCopy(pi: ExtensionAPI): void {
	const env = process.env as Record<string, string | undefined>;
	const options = readOptions(env);
	// Surface invalid env values ONCE at load. readOptions silently falls
	// back to defaults; validateOptions is the user-facing signal channel so
	// typos like PICOPY_WINDOW_MS=garbage do not fail invisibly.
	for (const msg of validateOptions(env)) {
		console.warn(`[pi-copy] ${msg}`);
	}
	const chord = createChord({ windowMs: options.windowMs, now: Date.now });

	/**
	 * In-flight status-clear timer. Scoped to this factory instance so a
	 * re-arm while armed, or a fire shortly after an arm, cancels the
	 * previously scheduled clear instead of leaking a stale setTimeout.
	 */
	let statusTimeout: ReturnType<typeof setTimeout> | undefined;
	let unsubscribeTerminalInput: (() => void) | undefined;
	let busy = false;

	const clearStatusTimer = (): void => {
		if (statusTimeout) {
			clearTimeout(statusTimeout);
			statusTimeout = undefined;
		}
	};

	const runFlow = async (ctx: ExtensionContext): Promise<void> => {
		if (busy) return;
		busy = true;
		try {
			clearStatusTimer();
			ctx.ui.setStatus("picopy", undefined);
			await runCopyToClipboard(ctx);
		} finally {
			busy = false;
		}
	};

	const handleChordTap = async (ctx: ExtensionContext): Promise<void> => {
		// Only meaningful in a real terminal.
		if (ctx.mode !== "tui") {
			ctx.ui.notify("pi-copy needs interactive (TUI) mode", "warning");
			return;
		}
		if (busy) return;
		const result = chord.tap();
		if (result === "arm") {
			// Show a hint and auto-clear it after the window so a lone tap
			// does not leave a stale status line.
			ctx.ui.setStatus("picopy", `press ${options.chordKey} again to copy…`);
			clearStatusTimer();
			statusTimeout = setTimeout(() => {
				statusTimeout = undefined;
				chord.reset();
				ctx.ui.setStatus("picopy", undefined);
			}, options.windowMs + 50);
			return;
		}
		// result === "fire"
		await runFlow(ctx);
	};

	// pi 1.11 reserves built-in editor shortcuts such as ctrl+k
	// (tui.editor.deleteToLineEnd) and skips extension shortcuts that conflict
	// with them. Listen to raw terminal input instead so the configured chord
	// works out of the box without a registerShortcut conflict diagnostic.
	pi.on("session_start", (_event, ctx) => {
		unsubscribeTerminalInput?.();
		unsubscribeTerminalInput = undefined;
		if (ctx.mode !== "tui") return;
		unsubscribeTerminalInput = ctx.ui.onTerminalInput((data) => {
			if (!matchesKey(data, options.chordKey as KeyId)) {
				return undefined;
			}
			void handleChordTap(ctx).catch((err: unknown) => {
				console.error("pi-copy chord failed:", err);
			});
			return { consume: true };
		});
	});

	pi.on("session_shutdown", () => {
		unsubscribeTerminalInput?.();
		unsubscribeTerminalInput = undefined;
		clearStatusTimer();
		chord.reset();
	});

	pi.registerCommand("picopy", {
		description: "Open $EDITOR and copy the result to the clipboard",
		handler: async (_args, ctx) => {
			if (ctx.mode !== "tui") {
				ctx.ui.notify("pi-copy needs interactive (TUI) mode", "warning");
				return;
			}
			await runFlow(ctx);
		},
	});
}
