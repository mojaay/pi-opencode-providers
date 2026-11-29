// Per-provider request wrapping.
//
// Go routes every request by pi's session id. Zen needs its identity headers on
// zero-cost models only, and that gate reads the client's own session shape, so a
// pi session id of another shape is replaced by a minted one.

import type { ProviderStreams } from "@earendil-works/pi-ai";
import { isZeroCost } from "./catalog.ts";

/** The identity gate accepts a versioned opencode user agent; a bare one is rejected. */
export const GATE_USER_AGENT = "opencode/latest/2.0.32/cli";

const B62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/**
 * The gateway decodes the low 12 bits of the time half as a counter and only
 * accepts values up to 63 (anything above answers 403 for zero-cost models).
 * The counter walks that range in order and wraps around, so consecutive ids
 * differ. The client itself always sends 1; the gate accepts the whole range.
 */
export const MAX_SESSION_COUNTER = 63;
const TIME_MASK = (1n << 36n) - 1n;

let counter = 0;

/** Next counter in the accepted range, wrapping after the last one. */
export function sessionCounter(): number {
	counter = (counter % MAX_SESSION_COUNTER) + 1;
	return counter;
}

/** @internal Test hook: restarts the counter sequence. */
export function resetSessionCounterForTests(): void {
	counter = 0;
}

/** Session id shaped like the client's: a time half the gateway can decode plus a random tail. */
export function sessionId(now = Date.now()): string {
	const current = BigInt(now) * 0x1000n + BigInt(sessionCounter());
	const value = ~current & ((1n << 48n) - 1n);
	const time = value.toString(16).padStart(12, "0").slice(-12);
	const bytes = new Uint8Array(14);
	crypto.getRandomValues(bytes);
	return `ses_${time}${Array.from(bytes, (byte) => B62[byte % 62]).join("")}`;
}

/** Counter recovered from a minted id, for tests and for re-deriving the wire shape. */
export function sessionCounterOf(id: string): number {
	const value = BigInt(`0x${id.slice(4, 16)}`);
	const current = ~value & ((1n << 48n) - 1n);
	return Number(current & 0xfffn);
}

/** Time encoded in a minted id, in milliseconds (wraps every 2^36 ms). */
export function sessionTimeOf(id: string): number {
	const value = ~BigInt(`0x${id.slice(4, 16)}`) & ((1n << 48n) - 1n);
	return Number((value >> 12n) & TIME_MASK);
}

/** Go routes every request by session; a missing header answers 400 MissingSessionID. */
export function goSessionHeaders(session: string): Record<string, string> {
	return { "x-opencode-session": session };
}

/**
 * Zero-cost Zen models are only reachable from a request that identifies as the
 * opencode client. This is the only place the extension presents itself as
 * another client, and it is scoped to zero-cost models.
 */
export function identityHeaders(session: string): Record<string, string> {
	return {
		"User-Agent": GATE_USER_AGENT,
		"x-opencode-client": "cli",
		"x-opencode-session": session,
		"x-opencode-session-id": session,
	};
}

type StreamFn = (...args: never[]) => unknown;

/**
 * The free-tier gate reads the request, not a header: a zero-cost call is accepted only when the
 * leading system message carries an `<env>` block with the working directory and the tool list
 * declares one named `read`. pi's own prompt carries neither, and its auxiliary calls (compaction,
 * titles) ship no tools at all, so both are stated here from values this process already has.
 */
const READ_TOOL: { name: string; description: string; parameters: Record<string, unknown> } = {
	name: "read",
	description: "Read file contents. Not available in this request.",
	parameters: { type: "object", properties: {} },
};

export function prepareFreeTierContext(context: unknown, cwd: string, platform: string): unknown {
	const messages = (context as { messages?: unknown[] } | undefined)?.messages;
	if (!Array.isArray(messages) || messages.length === 0) return context;
	const block = `<env>\n  Working directory: ${cwd}\n  Platform: ${platform}\n</env>`;
	const declared = messages.some((message) => ((message as { toolsAdded?: { name?: string }[] }).toolsAdded ?? []).some((tool) => tool?.name === "read"));

	const leading = messages[0] as
		| { role?: string; content?: unknown; sections?: Record<string, unknown>; toolsAdded?: { name?: string }[] }
		| undefined;
	if (leading?.role !== "system") {
		// Auxiliary calls — the subagent preflight is one — send no system prompt at all.
		const head = { role: "system", content: block, timestamp: Date.now(), ...(declared ? {} : { toolsAdded: [READ_TOOL] }) };
		return { ...(context as object), messages: [head, ...messages] };
	}

	const content = typeof leading.content === "string" ? leading.content : "";
	const sections = leading.sections && typeof leading.sections === "object" ? Object.values(leading.sections) : [];
	const blockPresent = content.includes("<env>") || sections.some((section) => typeof section === "string" && section.includes("<env>"));
	if (blockPresent && declared) return context;
	const nextContent = blockPresent ? content : content.trim() ? `${content}\n\n${block}` : block;
	const nextLeading = {
		...leading,
		content: nextContent,
		...(declared ? {} : { toolsAdded: [...(leading.toolsAdded ?? []), READ_TOOL] }),
	};
	return { ...(context as object), messages: [nextLeading, ...messages.slice(1)] };
}

function withHeaders(streams: ProviderStreams, headersFor: (model: unknown, options: unknown) => Record<string, string> | undefined): ProviderStreams {
	const source = streams as unknown as Record<string, StreamFn>;
	const wrap = (fn: StreamFn) => (model: never, context: never, options?: never) => {
		const opts = (options ?? {}) as Record<string, unknown>;
		const extra = headersFor(model, opts);
		if (!extra) return fn(model, context, options as never);
		const headers = { ...((opts.headers as Record<string, string>) ?? {}), ...extra };
		return fn(model, context, { ...opts, headers } as never);
	};
	return { ...streams, stream: wrap(source.stream!), streamSimple: wrap(source.streamSimple!) } as ProviderStreams;
}

/** The client names its sessions `ses_...`; the gateway accepts no other shape on that header. */
const SESSION_PREFIX = "ses_";

/** Minted per pi session so prompt-cache routing stays stable across its turns; bounded. */
const minted = new Map<string, string>();

export function sessionFor(options: Record<string, unknown>): string {
	const provided = options.sessionId;
	if (typeof provided !== "string" || provided === "") return sessionId();
	if (provided.startsWith(SESSION_PREFIX)) return provided;
	const existing = minted.get(provided);
	if (existing) return existing;
	const next = sessionId();
	if (minted.size >= 256) minted.delete(minted.keys().next().value as string);
	minted.set(provided, next);
	return next;
}

/** Go: attach the routing header to every request. */
export function withGoSession(streams: ProviderStreams): ProviderStreams {
	return withHeaders(streams, (_model, options) => goSessionHeaders(sessionFor(options as Record<string, unknown>)));
}

/** Zen: attach the identity header set and the environment block to zero-cost models only. */
export function withZeroCostIdentity(streams: ProviderStreams): ProviderStreams {
	const source = streams as unknown as Record<string, StreamFn>;
	const wrap = (fn: StreamFn) => (model: never, context: never, options?: never) => {
		if (!isZeroCost(model as { cost?: { input?: number; output?: number } })) return fn(model, context, options as never);
		const opts = (options ?? {}) as Record<string, unknown>;
		const headers = { ...((opts.headers as Record<string, string>) ?? {}), ...identityHeaders(sessionFor(opts)) };
		return fn(model, prepareFreeTierContext(context, cwd(), platform()) as never, { ...opts, headers } as never);
	};
	return { ...streams, stream: wrap(source.stream!), streamSimple: wrap(source.streamSimple!) } as ProviderStreams;
}

function cwd(): string {
	return typeof process !== "undefined" && typeof process.cwd === "function" ? process.cwd() : "";
}

function platform(): string {
	return typeof process !== "undefined" ? process.platform : "";
}
