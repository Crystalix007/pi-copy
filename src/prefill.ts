import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { PrefillSource } from "./options.js";

/** Minimal shape of a session entry we inspect for prefill content. */
export interface PrefillEntryLike {
	type?: string;
	message?: {
		role?: string;
		content?: unknown;
	};
}

interface TextPart {
	type?: string;
	text?: string;
}

function textFromContent(content: unknown): string {
	if (typeof content === "string") {
		return content;
	}
	if (!Array.isArray(content)) {
		return "";
	}
	const parts: string[] = [];
	for (const part of content) {
		if (part === null || typeof part !== "object") continue;
		const candidate = part as TextPart;
		if (candidate.type === "text" && typeof candidate.text === "string") {
			parts.push(candidate.text);
		}
	}
	return parts.join("\n");
}

function findLastMessageText(
	entries: readonly PrefillEntryLike[],
	role: string,
): string | undefined {
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		if (entry?.type !== "message") {
			continue;
		}
		const message = entry.message;
		if (message?.role !== role) {
			continue;
		}
		const text = textFromContent(message.content);
		if (text.trim() !== "") {
			return text.trim();
		}
	}
	return undefined;
}

/**
 * PURE: pick the prefill text from session entries for the given source.
 * `editor` is handled by `resolvePrefill` because it reads the live prompt.
 * Returns `undefined` when the source has no content (or is `none`).
 */
export function extractPrefillFromEntries(
	entries: readonly PrefillEntryLike[],
	source: PrefillSource,
): string | undefined {
	switch (source) {
		case "none":
		case "editor":
			return undefined;
		case "lastAssistant":
			return findLastMessageText(entries, "assistant");
		case "lastUser":
			return findLastMessageText(entries, "user");
		case "lastToolResult":
			return findLastMessageText(entries, "toolResult");
		default:
			return undefined;
	}
}

/**
 * Resolve the initial editor buffer content from the configured prefill
 * source. `editor` reads the current pi prompt text; the message sources read
 * the active session branch. Returns `undefined` when there is nothing to
 * prefill (the editor opens empty).
 */
export function resolvePrefill(
	ctx: Pick<ExtensionContext, "sessionManager" | "ui">,
	source: PrefillSource,
): string | undefined {
	if (source === "none") {
		return undefined;
	}
	if (source === "editor") {
		const text = ctx.ui.getEditorText();
		return text.trim() === "" ? undefined : text;
	}
	const branch = ctx.sessionManager.getBranch() as readonly PrefillEntryLike[];
	return extractPrefillFromEntries(branch, source);
}
