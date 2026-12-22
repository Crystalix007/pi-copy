import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/handler.js", () => ({
	runCopyToClipboard: vi.fn(async () => {}),
}));

import { runCopyToClipboard } from "../src/handler.js";
import piCopy from "../src/index.js";

interface FakeCtx {
	ctx: ExtensionContext;
	notify: ReturnType<typeof vi.fn>;
	setStatus: ReturnType<typeof vi.fn>;
	inputHandler: ((data: string) => unknown) | undefined;
	unsubscribe: ReturnType<typeof vi.fn>;
}

function makeFakeCtx(mode: ExtensionContext["mode"] = "tui"): FakeCtx {
	const notify = vi.fn();
	const setStatus = vi.fn();
	const unsubscribe = vi.fn();
	let inputHandler: ((data: string) => unknown) | undefined;
	const ctx = {
		mode,
		ui: {
			notify,
			setStatus,
			onTerminalInput: vi.fn((handler: (data: string) => unknown) => {
				inputHandler = handler;
				return unsubscribe;
			}),
			getEditorText: vi.fn(() => ""),
		},
		sessionManager: { getBranch: vi.fn(() => []) },
	} as unknown as ExtensionContext;
	return {
		ctx,
		notify,
		setStatus,
		get inputHandler() {
			return inputHandler;
		},
		unsubscribe,
	};
}

function makeFakePi(): {
	pi: ExtensionAPI;
	handlers: Map<string, (event: unknown, ctx: ExtensionContext) => unknown>;
	commands: Map<string, (args: string, ctx: ExtensionContext) => unknown>;
	registerShortcut: ReturnType<typeof vi.fn>;
} {
	const handlers = new Map<
		string,
		(event: unknown, ctx: ExtensionContext) => unknown
	>();
	const commands = new Map<
		string,
		(args: string, ctx: ExtensionContext) => unknown
	>();
	const registerShortcut = vi.fn();
	const pi = {
		on: (event: string, handler: (event: unknown, ctx: ExtensionContext) => unknown) => {
			handlers.set(event, handler);
			return () => {};
		},
		registerCommand: (
			name: string,
			options: { handler: (args: string, ctx: ExtensionContext) => unknown },
		) => {
			commands.set(name, options.handler);
		},
		registerShortcut,
	} as unknown as ExtensionAPI;
	return { pi, handlers, commands, registerShortcut };
}

describe("piCopy factory", () => {
	const saved = {
		PICOPY_KEY: process.env.PICOPY_KEY,
		PICOPY_WINDOW_MS: process.env.PICOPY_WINDOW_MS,
		PICOPY_REQUIRE_EXIT_ZERO: process.env.PICOPY_REQUIRE_EXIT_ZERO,
		PICOPY_EDITOR: process.env.PICOPY_EDITOR,
		PICOPY_PREFILL: process.env.PICOPY_PREFILL,
	};

	beforeEach(() => {
		vi.clearAllMocks();
		for (const key of Object.keys(saved)) {
			delete process.env[key];
		}
	});

	afterEach(() => {
		for (const [key, value] of Object.entries(saved)) {
			if (value === undefined) {
				delete process.env[key];
			} else {
				process.env[key] = value;
			}
		}
	});

	it("does not register a conflicting extension shortcut; uses raw terminal input", () => {
		const { pi, registerShortcut } = makeFakePi();
		piCopy(pi);
		expect(registerShortcut).not.toHaveBeenCalled();
	});

	it("session_start subscribes to terminal input and consumes the chord key", async () => {
		const { pi, handlers } = makeFakePi();
		piCopy(pi);
		const fake = makeFakeCtx();
		await handlers.get("session_start")?.({}, fake.ctx);

		expect(fake.inputHandler).toBeDefined();
		expect(fake.inputHandler?.("x")).toBeUndefined();
		// Legacy terminal encoding of ctrl+k is the vertical-tab control char.
		expect(fake.inputHandler?.("\x0b")).toEqual({ consume: true });
		expect(fake.setStatus).toHaveBeenCalledWith(
			"picopy",
			"press ctrl+k again to copy…",
		);
		expect(runCopyToClipboard).not.toHaveBeenCalled();

		fake.inputHandler?.("\x0b");
		await vi.waitFor(() => {
			expect(runCopyToClipboard).toHaveBeenCalledTimes(1);
		});
		expect(fake.setStatus).toHaveBeenLastCalledWith("picopy", undefined);
	});

	it("session_shutdown unsubscribes the terminal input listener", async () => {
		const { pi, handlers } = makeFakePi();
		piCopy(pi);
		const fake = makeFakeCtx();
		await handlers.get("session_start")?.({}, fake.ctx);
		handlers.get("session_shutdown")?.({}, fake.ctx);
		expect(fake.unsubscribe).toHaveBeenCalledTimes(1);
	});

	it("does not subscribe in non-tui modes", async () => {
		const { pi, handlers } = makeFakePi();
		piCopy(pi);
		const fake = makeFakeCtx("print");
		await handlers.get("session_start")?.({}, fake.ctx);
		expect(fake.inputHandler).toBeUndefined();
	});

	it("/picopy command runs the flow in tui mode", async () => {
		const { pi, commands } = makeFakePi();
		piCopy(pi);
		const fake = makeFakeCtx();
		await commands.get("picopy")?.("", fake.ctx);
		expect(runCopyToClipboard).toHaveBeenCalledTimes(1);
	});

	it("/picopy command warns in non-tui mode", async () => {
		const { pi, commands } = makeFakePi();
		piCopy(pi);
		const fake = makeFakeCtx("print");
		await commands.get("picopy")?.("", fake.ctx);
		expect(fake.notify).toHaveBeenCalledWith(
			"pi-copy needs interactive (TUI) mode",
			"warning",
		);
		expect(runCopyToClipboard).not.toHaveBeenCalled();
	});
});
