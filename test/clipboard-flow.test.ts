import type { ChildProcess } from "node:child_process";
import { Writable } from "node:stream";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import {
	copyAndNotify,
	installHint,
	type ClipboardFlowDeps,
} from "../src/clipboard-flow.js";

function fakeSpawn(opts: {
	exitCode?: number;
	error?: { code: string; message: string };
}): {
	spawn: NonNullable<ClipboardFlowDeps["spawn"]>;
	calls: Array<{ cmd: string; args: string[] }>;
	chunks: Buffer[];
} {
	const calls: Array<{ cmd: string; args: string[] }> = [];
	const chunks: Buffer[] = [];
	const handlers: Record<string, Array<(...args: unknown[]) => void>> = {};

	const stdin = new Writable({
		write(chunk: Buffer, _enc, cb) {
			chunks.push(Buffer.from(chunk));
			cb();
		},
	});
	const child = {
		stdin,
		on(event: string, cb: (...args: unknown[]) => void) {
			let list = handlers[event];
			if (!list) {
				list = [];
				handlers[event] = list;
			}
			list.push(cb);
			return child;
		},
	};

	const spawn = (
		cmd: string,
		args: readonly string[],
		_options: unknown,
	): ChildProcess => {
		calls.push({ cmd, args: [...args] });
		process.nextTick(() => {
			if (opts.error) {
				for (const cb of handlers.error ?? []) cb(opts.error);
			} else {
				for (const cb of handlers.close ?? []) cb(opts.exitCode ?? 0);
			}
		});
		return child as unknown as ChildProcess;
	};

	return {
		spawn: spawn as unknown as NonNullable<ClipboardFlowDeps["spawn"]>,
		calls,
		chunks,
	};
}

function makeCtx(): {
	ctx: Pick<ExtensionContext, "ui">;
	notify: ReturnType<typeof vi.fn>;
} {
	const notify = vi.fn();
	const ctx = { ui: { notify } } as unknown as Pick<ExtensionContext, "ui">;
	return { ctx, notify };
}

describe("installHint", () => {
	it("returns platform-specific tips", () => {
		expect(installHint("darwin")).toContain("pbcopy");
		expect(installHint("win32")).toContain("clip.exe");
		expect(installHint("linux")).toMatch(/wl-copy|xclip/);
		expect(installHint("android")).toContain("termux-api");
		expect(installHint("freebsd")).toMatch(/no clipboard tool/);
	});
});

describe("copyAndNotify", () => {
	it("success -> info notify with char count and copies text", async () => {
		const { ctx, notify } = makeCtx();
		const fake = fakeSpawn({ exitCode: 0 });
		const result = await copyAndNotify(ctx, "hello", {
			platform: "darwin",
			env: {},
			spawn: fake.spawn,
		});

		expect(result).toEqual({ ok: true });
		expect(fake.chunks.map((c) => c.toString("utf8")).join("")).toBe("hello");
		expect(notify).toHaveBeenCalledTimes(1);
		expect(notify).toHaveBeenCalledWith(
			"pi-copy: copied 5 chars to clipboard",
			"info",
		);
	});

	it("ENOENT -> actionable 'tool not found' notify with platform hint", async () => {
		const { ctx, notify } = makeCtx();
		const fake = fakeSpawn({
			error: { code: "ENOENT", message: "spawn pbcopy ENOENT" },
		});
		const result = await copyAndNotify(ctx, "hello", {
			platform: "darwin",
			env: {},
			spawn: fake.spawn,
		});

		expect(result.ok).toBe(false);
		expect(notify).toHaveBeenCalledTimes(1);
		expect(notify).toHaveBeenCalledWith(
			"pi-copy: clipboard tool not found. pbcopy should be built in",
			"error",
		);
	});

	it("non-zero exit -> 'clipboard write failed' notify (no install hint)", async () => {
		const { ctx, notify } = makeCtx();
		const fake = fakeSpawn({ exitCode: 2 });
		const result = await copyAndNotify(ctx, "hello", {
			platform: "darwin",
			env: {},
			spawn: fake.spawn,
		});

		expect(result.ok).toBe(false);
		expect(notify).toHaveBeenCalledTimes(1);
		expect(notify.mock.calls[0]?.[0]).toMatch(/clipboard write failed/);
		expect(notify.mock.calls[0]?.[0]).toMatch(/code 2/);
		expect(notify.mock.calls[0]?.[0]).not.toMatch(/clipboard tool not found/);
		expect(notify.mock.calls[0]?.[1]).toBe("error");
	});

	it("passes which through to the clipboard picker", async () => {
		const { ctx } = makeCtx();
		const fake = fakeSpawn({ exitCode: 0 });
		const result = await copyAndNotify(ctx, "x", {
			platform: "linux",
			env: {},
			spawn: fake.spawn,
			which: (cmd) => cmd === "xsel",
		});
		expect(result).toEqual({ ok: true });
		expect(fake.calls[0]).toEqual({
			cmd: "xsel",
			args: ["--clipboard", "--input"],
		});
	});
});
