import { spawn, type spawn as spawnType } from "node:child_process";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { copyToClipboard, type CopyResult } from "./clipboard.js";

export interface ClipboardFlowDeps {
	/** Override the real spawn (tests inject a fake). */
	spawn?: typeof spawnType;
	/** Optional clipboard-binary presence check (tests inject). */
	which?: (command: string) => boolean;
	/** Override process.platform (tests inject). */
	platform?: NodeJS.Platform;
	/** Override process.env (tests inject). */
	env?: Record<string, string | undefined>;
}

/**
 * Platform-specific install tip for the actionable "clipboard tool not
 * found" notify. PURE: returns a short string describing how to get a
 * clipboard tool for the given platform, or a generic fallback for anything
 * `pickClipboard` does not cover (freebsd, openbsd, aix, sunos, ...).
 */
export function installHint(platform: NodeJS.Platform): string {
	switch (platform) {
		case "darwin":
			return "pbcopy should be built in";
		case "win32":
			return "clip.exe should be built in";
		case "linux":
			return "install wl-copy (Wayland) or xclip/xsel (X11)";
		case "android":
			return "pkg install termux-api";
		default:
			return "no clipboard tool available for this platform";
	}
}

/**
 * Copy `content` to the system clipboard and notify the user of the outcome.
 * Success emits an info notification with the character count. A missing
 * clipboard binary ("not found" / ENOENT) gets the platform install hint;
 * any other failure surfaces the underlying error. Returns the raw copy result.
 */
export async function copyAndNotify(
	ctx: Pick<ExtensionContext, "ui">,
	content: string,
	deps: ClipboardFlowDeps = {},
): Promise<CopyResult> {
	const platform = deps.platform ?? process.platform;
	const env = deps.env ?? (process.env as Record<string, string | undefined>);
	const result = await copyToClipboard(content, {
		platform,
		env,
		deps: { spawn: deps.spawn ?? spawn, which: deps.which },
	});
	if (result.ok) {
		ctx.ui.notify(
			`pi-copy: copied ${content.length} chars to clipboard`,
			"info",
		);
		return result;
	}

	const err = result.error ?? "unknown error";
	if (err.includes("not found")) {
		ctx.ui.notify(
			`pi-copy: clipboard tool not found. ${installHint(platform)}`,
			"error",
		);
	} else {
		ctx.ui.notify(`pi-copy: clipboard write failed: ${err}`, "error");
	}
	return result;
}
