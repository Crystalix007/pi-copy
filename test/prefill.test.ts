import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import {
	extractPrefillFromEntries,
	resolvePrefill,
	type PrefillEntryLike,
} from "../src/prefill.js";

function messageEntry(
	role: string,
	content: unknown,
): PrefillEntryLike {
	return { type: "message", message: { role, content } };
}

describe("extractPrefillFromEntries", () => {
	const entries: PrefillEntryLike[] = [
		{ type: "session_info", name: "demo" } as PrefillEntryLike,
		messageEntry("user", "first question"),
		messageEntry("assistant", [
			{ type: "thinking", thinking: "secret" },
			{ type: "text", text: "first answer" },
		]),
		messageEntry("toolResult", [{ type: "text", text: "tool output" }]),
		messageEntry("user", [
			{ type: "text", text: "second" },
			{ type: "text", text: "question" },
		]),
		messageEntry("assistant", [
			{ type: "text", text: "last answer" },
			{ type: "toolCall", id: "c1", name: "read", arguments: {} },
		]),
	];

	it("none returns undefined", () => {
		expect(extractPrefillFromEntries(entries, "none")).toBeUndefined();
	});

	it("editor returns undefined (resolved from live prompt separately)", () => {
		expect(extractPrefillFromEntries(entries, "editor")).toBeUndefined();
	});

	it("lastAssistant returns the latest assistant text", () => {
		expect(extractPrefillFromEntries(entries, "lastAssistant")).toBe(
			"last answer",
		);
	});

	it("lastUser returns the latest user text (array content joined)", () => {
		expect(extractPrefillFromEntries(entries, "lastUser")).toBe(
			"second\nquestion",
		);
	});

	it("lastToolResult returns the latest tool result text", () => {
		expect(extractPrefillFromEntries(entries, "lastToolResult")).toBe(
			"tool output",
		);
	});

	it("skips assistant messages with no text", () => {
		const onlyTool: PrefillEntryLike[] = [
			messageEntry("assistant", [{ type: "text", text: "answer" }]),
			messageEntry("assistant", [
				{ type: "toolCall", id: "c1", name: "read", arguments: {} },
			]),
		];
		expect(extractPrefillFromEntries(onlyTool, "lastAssistant")).toBe("answer");
	});

	it("ignores non-message entries and returns undefined when missing", () => {
		expect(
				extractPrefillFromEntries(
				[{ type: "compaction", summary: "summary" } as PrefillEntryLike],
				"lastAssistant",
			),
		).toBeUndefined();
	});
});

describe("resolvePrefill", () => {
	it("none does not touch the session or editor", () => {
		const getBranch = vi.fn(() => []);
		const getEditorText = vi.fn(() => "prompt");
		const ctx = {
			sessionManager: { getBranch },
			ui: { getEditorText },
		} as unknown as Pick<ExtensionContext, "sessionManager" | "ui">;
		expect(resolvePrefill(ctx, "none")).toBeUndefined();
		expect(getBranch).not.toHaveBeenCalled();
		expect(getEditorText).not.toHaveBeenCalled();
	});

	it("editor reads the current prompt text", () => {
		const ctx = {
			sessionManager: { getBranch: vi.fn(() => []) },
			ui: { getEditorText: vi.fn(() => "draft prompt") },
		} as unknown as Pick<ExtensionContext, "sessionManager" | "ui">;
		expect(resolvePrefill(ctx, "editor")).toBe("draft prompt");
	});

	it("editor returns undefined for a blank prompt", () => {
		const ctx = {
			sessionManager: { getBranch: vi.fn(() => []) },
			ui: { getEditorText: vi.fn(() => "   ") },
		} as unknown as Pick<ExtensionContext, "sessionManager" | "ui">;
		expect(resolvePrefill(ctx, "editor")).toBeUndefined();
	});

	it("message sources read the active branch", () => {
		const branch = [
			messageEntry("user", "hello"),
			messageEntry("assistant", [{ type: "text", text: "hi" }]),
		];
		const ctx = {
			sessionManager: { getBranch: vi.fn(() => branch) },
			ui: { getEditorText: vi.fn(() => "") },
		} as unknown as Pick<ExtensionContext, "sessionManager" | "ui">;
		expect(resolvePrefill(ctx, "lastAssistant")).toBe("hi");
		expect(resolvePrefill(ctx, "lastUser")).toBe("hello");
	});
});
