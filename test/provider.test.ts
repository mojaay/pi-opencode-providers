import { beforeEach, describe, expect, test } from "bun:test";
import { healAllModels, healChatModels, providers, resetExtensionStateForTests, selectPersistedModels } from "../src/extension.ts";
import { currentCredential, forgetToken, rememberCredential, rememberToken } from "../src/token.ts";


function provider(id: string) {
	const found = providers.find((entry) => entry.id === id);
	if (!found) throw new Error(`provider ${id} not registered`);
	return found;
}

describe("provider registration", () => {
	beforeEach(() => {
		forgetToken();
		resetExtensionStateForTests();
	});

	test("registers exactly pi's own ids so the built-in definitions are replaced", () => {
		expect(providers.map((entry) => entry.id)).toEqual(["opencode", "opencode-go"]);
		expect(providers.map((entry) => entry.name)).toEqual(["OpenCode", "OpenCode Go"]);
	});

	test("ships no built-in model list", () => {
		for (const entry of providers) expect(entry.getModels()).toEqual([]);
	});

	test("offers the device login on both providers and no key prompt", () => {
		for (const entry of providers) {
			expect(entry.auth.oauth?.name).toBe("OpenCode (workspace)");
			expect(typeof entry.auth.oauth?.login).toBe("function");
			expect(typeof entry.auth.oauth?.refresh).toBe("function");
			// No api-key method exists, so pi renders no key entry to sign in with.
			expect(entry.auth.apiKey).toBeUndefined();
		}
	});
});

describe("persisted catalog selection", () => {
	beforeEach(() => {
		forgetToken();
		resetExtensionStateForTests();
	});

	const chat = (extra: Record<string, unknown>) =>
		({ id: "m", name: "m", api: "openai-completions", provider: "opencode", baseUrl: "https://x/v1", reasoning: true, input: ["text"], cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 }, contextWindow: 1, maxTokens: 1, ...extra }) as never;

	test("keeps models this extension wrote and rejects the built-in list", () => {
		const marked = chat({ piOpencodeCatalog: true });
		const unmarkedButOurs = chat({});
		const builtIn = chat({ compat: { supportsStore: false }, inputLimits: { images: {} } });
		const otherProvider = chat({ provider: "someone-else" });
		const kept = selectPersistedModels([marked, unmarkedButOurs, builtIn, otherProvider], "opencode");
		expect(kept.map((model) => model.id)).toEqual(["m", "m"]);
	});

	test("returns nothing when the entry belongs to another provider", () => {
		expect(selectPersistedModels([chat({})], "opencode-go")).toEqual([]);
	});

	test("keeps a classifier entry out of the chat catalog and in the full one", () => {
		const classifier = {
			id: "jev-1.13-free",
			name: "Jev 1.13 Free",
			type: "classifier",
			api: "typesafe-system-one",
			provider: "opencode",
			baseUrl: "https://opencode.ai/inference/systemone/v1",
			input: ["text"],
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			contextWindow: 64000,
		} as never;
		const chatModel = chat({ piOpencodeCatalog: true });
		expect(healChatModels("opencode", [chatModel, classifier]).map((model) => model.id)).toEqual(["m"]);
		expect(healAllModels("opencode", [chatModel, classifier]).map((model) => model.id)).toEqual(["m", "jev-1.13-free"]);
	});
});

describe("catalog publication", () => {
	beforeEach(() => {
		forgetToken();
		resetExtensionStateForTests();
	});

	const stored = {
		models: [
			{
				id: "big-pickle",
				name: "Big Pickle",
				api: "openai-completions",
				provider: "opencode",
				baseUrl: "https://opencode.ai/inference/openai/v1",
				reasoning: true,
				input: ["text"],
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				contextWindow: 200000,
				maxTokens: 32000,
				piOpencodeCatalog: true,
			},
		],
	} as never;

	let lastPersist: unknown = "unset";

	async function restore(credential: unknown) {
		await provider("opencode").refreshModels?.({
			credential,
			stored,
			publish: async (publication: { update?: () => void; persist?: unknown }) => {
				if (publication.persist !== undefined) lastPersist = publication.persist;
				publication.update?.();
				return true;
			},
			allowNetwork: false,
			signal: new AbortController().signal,
		} as never);
		return provider("opencode").getModels().map((model) => model.id);
	}

	test("hides the catalog once the provider has no credential, which is what a logout leaves behind", async () => {
		lastPersist = "unset";
		expect(await restore(undefined)).toEqual([]);
		expect(lastPersist).toBeNull();
	});

	test("keeps the stored catalog on an offline start of a signed-in provider", async () => {
		expect(await restore({ type: "oauth", access: "st_shared", refresh: "rt", expires: Date.now() + 1000 })).toEqual(["big-pickle"]);
	});
});
