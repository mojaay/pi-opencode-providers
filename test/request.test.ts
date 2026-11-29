import { describe, expect, test } from "bun:test";
import type { ProviderStreams } from "@earendil-works/pi-ai";
import { prepareFreeTierContext, GATE_USER_AGENT, goSessionHeaders, identityHeaders, MAX_SESSION_COUNTER, resetSessionCounterForTests, sessionCounterOf, sessionFor, sessionId, sessionTimeOf, withGoSession, withZeroCostIdentity } from "../src/request.ts";

interface Recorded {
	model: unknown;
	context: unknown;
	options: Record<string, unknown> | undefined;
}

function recordingStreams(): { streams: ProviderStreams; recorded: Recorded[] } {
	const recorded: Recorded[] = [];
	const streams = {
		stream: (model: never, context: never, options?: never) => {
			recorded.push({ model, context, options: options as Record<string, unknown> | undefined });
			return "stream";
		},
		streamSimple: (model: never, context: never, options?: never) => {
			recorded.push({ model, context, options: options as Record<string, unknown> | undefined });
			return "simple";
		},
	} as unknown as ProviderStreams;
	return { streams, recorded };
}

describe("session identity", () => {
	test("mints a client-shaped session id", () => {
		expect(sessionId()).toMatch(/^ses_[0-9a-f]{12}[0-9A-Za-z]{14}$/);
	});

	test("walks the accepted counter range in order and wraps", () => {
		resetSessionCounterForTests();
		const counters = Array.from({ length: MAX_SESSION_COUNTER + 2 }, () => sessionCounterOf(sessionId()));
		expect(counters.slice(0, MAX_SESSION_COUNTER)).toEqual(Array.from({ length: MAX_SESSION_COUNTER }, (_, index) => index + 1));
		expect(counters.slice(MAX_SESSION_COUNTER)).toEqual([1, 2]);
	});

	test("keeps the creation time in the time half", () => {
		const now = Date.now();
		const decoded = sessionTimeOf(sessionId(now));
		expect(decoded).toBe(now % 2 ** 36);
	});

	test("go needs one routing header and zen needs the full identity set", () => {
		expect(goSessionHeaders("ses_x")).toEqual({ "x-opencode-session": "ses_x" });
		expect(identityHeaders("ses_x")).toEqual({
			"User-Agent": GATE_USER_AGENT,
			"x-opencode-client": "cli",
			"x-opencode-session": "ses_x",
			"x-opencode-session-id": "ses_x",
		});
	});
});

describe("go wrapping", () => {
	test("adds the routing header to both entry points and keeps the caller's headers", () => {
		const { streams, recorded } = recordingStreams();
		const wrapped = withGoSession(streams);
		wrapped.stream({ id: "m" } as never, {} as never, { headers: { "x-custom": "1" }, sessionId: "ses_given" } as never);
		wrapped.streamSimple({ id: "m" } as never, {} as never, undefined as never);

		expect(recorded[0]!.options?.headers).toEqual({ "x-custom": "1", "x-opencode-session": "ses_given" });
		const generated = (recorded[1]!.options?.headers as Record<string, string>)["x-opencode-session"];
		expect(generated).toMatch(/^ses_/);
	});
});

describe("zen wrapping", () => {
	test("attaches the identity headers to zero-cost models only", () => {
		const { streams, recorded } = recordingStreams();
		const wrapped = withZeroCostIdentity(streams);
		wrapped.stream({ id: "free", cost: { input: 0, output: 0 } } as never, {} as never, undefined as never);
		wrapped.stream({ id: "paid", cost: { input: 1, output: 2 } } as never, {} as never, undefined as never);

		const free = recorded[0]!.options?.headers as Record<string, string>;
		expect(free["x-opencode-client"]).toBe("cli");
		expect(free["User-Agent"]).toBe(GATE_USER_AGENT);
		expect(recorded[1]!.options).toBeUndefined();
	});

	test("judges cost, not the id suffix", () => {
		const { streams, recorded } = recordingStreams();
		const wrapped = withZeroCostIdentity(streams);
		wrapped.stream({ id: "named-free-but-paid", cost: { input: 0, output: 0.5 } } as never, {} as never, undefined as never);
		expect(recorded[0]!.options).toBeUndefined();
	});
});

describe("session shape on the wire", () => {
	test("keeps a client-shaped id and replaces one of another shape", () => {
		const clientId = sessionId();
		expect(sessionFor({ sessionId: clientId })).toBe(clientId);
		const replaced = sessionFor({ sessionId: "01a223e9-3a29-76ae-b4cb-ef7e586e65eb" });
		expect(replaced).toMatch(/^ses_[0-9a-f]{12}[0-9A-Za-z]{14}$/);
		expect(replaced).not.toContain("01a223e9");
	});

	test("mints once per pi session so every turn reuses it", () => {
		const first = sessionFor({ sessionId: "pi-session-1" });
		expect(sessionFor({ sessionId: "pi-session-1" })).toBe(first);
		expect(sessionFor({ sessionId: "pi-session-2" })).not.toBe(first);
	});

	test("mints for a missing id", () => {
		expect(sessionFor({})).toMatch(/^ses_/);
	});
});

type Leading = { messages: { role?: string; content: string; sections?: Record<string, unknown> }[] };

describe("environment block", () => {
	const leading = (content: unknown, extra: Record<string, unknown> = {}): { messages: Record<string, unknown>[] } => ({
		messages: [{ role: "system", content, ...extra }, { role: "user", content: "hi" }],
	});

	test("adds the block to an empty base prompt", () => {
		const next = prepareFreeTierContext(leading(""), "/work", "darwin") as Leading;
		expect(next.messages[0]!.content).toBe("<env>\n  Working directory: /work\n  Platform: darwin\n</env>");
		expect(next.messages[1]).toEqual({ role: "user", content: "hi" });
	});

	test("appends to an existing base prompt", () => {
		const next = prepareFreeTierContext(leading("You are a coding assistant."), "/work", "linux") as Leading;
		expect(next.messages[0]!.content).toBe("You are a coding assistant.\n\n<env>\n  Working directory: /work\n  Platform: linux\n</env>");
	});

	test("leaves a prompt that already carries the block alone", () => {
		const context = leading("Done.\n\n<env>\n  Working directory: /elsewhere\n</env>");
		const next = prepareFreeTierContext(context, "/work", "darwin") as Leading;
		expect(next.messages[0]!.content).toBe("Done.\n\n<env>\n  Working directory: /elsewhere\n</env>");
	});

	test("finds the block inside a named section", () => {
		const context = leading("", { sections: { cwd: "<env>\n  Working directory: /x\n</env>" } });
		const next = prepareFreeTierContext(context, "/work", "darwin") as Leading;
		expect(next.messages[0]!.content).toBe("");
		expect(next.messages[0]!.sections).toEqual({ cwd: "<env>\n  Working directory: /x\n</env>" });
	});

	test("prepends a system message to a request that sends none", () => {
		const context = { messages: [{ role: "user", content: "ping", timestamp: 1 }] };
		const next = prepareFreeTierContext(context, "/work", "darwin") as {
			messages: { role: string; content: string; timestamp?: number; toolsAdded?: { name?: string }[] }[];
		};
		expect(next.messages).toHaveLength(2);
		expect(next.messages[0]!.role).toBe("system");
		expect(next.messages[0]!.content).toBe("<env>\n  Working directory: /work\n  Platform: darwin\n</env>");
		expect(next.messages[0]!.toolsAdded?.map((tool) => tool.name)).toEqual(["read"]);
		expect(next.messages[1]).toEqual({ role: "user", content: "ping", timestamp: 1 });
	});

	test("declares a read tool when the request ships none", () => {
		const next = prepareFreeTierContext(leading("<env>\n  Working directory: /x\n</env>"), "/work", "darwin") as Leading & {
			messages: { toolsAdded?: { name?: string }[] }[];
		};
		expect(next.messages[0]!.toolsAdded?.map((tool) => tool.name)).toEqual(["read"]);
	});

	test("keeps the tool list when it already declares read", () => {
		const context = leading("<env>\n  Working directory: /x\n</env>", { toolsAdded: [{ name: "read" }, { name: "bash" }] });
		expect(prepareFreeTierContext(context, "/work", "darwin")).toBe(context);
	});

	test("reaches the request for zero-cost models and not for paid ones", () => {
		const { streams, recorded } = recordingStreams();
		const wrapped = withZeroCostIdentity(streams);
		const context = leading("");
		wrapped.stream({ id: "free", cost: { input: 0, output: 0 } } as never, context as never, undefined as never);
		wrapped.stream({ id: "paid", cost: { input: 1, output: 0 } } as never, context as never, undefined as never);

		const free = recorded[0]!.context as Leading;
		expect(free.messages[0]!.content).toContain("<env>");
		expect(recorded[1]!.context).toBe(context);
	});
});
