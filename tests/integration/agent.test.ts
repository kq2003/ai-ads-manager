// Test case 22 (Technical Design section 8): with a scripted mock model, calling generateAds before
// the brand kit is confirmed gets { ok: false } back as a tool result (the stream doesn't crash), and
// the agent's next step is confirmBrandKit, where the loop stops for the user.
import { afterAll, describe, expect, it } from "vitest";
import { generateText, isStepCount } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import type { LanguageModelV4CallOptions, LanguageModelV4GenerateResult } from "@ai-sdk/provider";
import { buildTools } from "@/server/agent/tools";
import { brandsRepo } from "@/server/repositories/brands";
import { secretClient } from "./supabase";

const db = secretClient();
const created: string[] = [];
afterAll(async () => {
  if (created.length) await db.from("brands").delete().in("id", created);
});

const toolCall = (toolName: string, input: object): LanguageModelV4GenerateResult => ({
  content: [{ type: "tool-call", toolCallId: `call-${toolName}`, toolName, input: JSON.stringify(input) }],
  finishReason: { unified: "tool-calls", raw: "tool_use" },
  usage: { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } },
  warnings: [],
});

describe("agent guard order (22)", () => {
  it("generateAds before confirmBrandKit returns ok: false, and the agent calls confirmBrandKit next", async () => {
    const brand = await brandsRepo().insert({ store_url: `https://agent-${crypto.randomUUID().slice(0, 8)}.example`, research_status: "needs_confirmation" });
    created.push(brand.id);

    const seen: LanguageModelV4CallOptions[] = [];
    const model = new MockLanguageModelV4({
      doGenerate: async (options) => {
        seen.push(options);
        return seen.length === 1 ? toolCall("generateAds", { campaignId: crypto.randomUUID() }) : toolCall("confirmBrandKit", {});
      },
    });

    const result = await generateText({ model, tools: buildTools({ brandId: brand.id, sessionId: crypto.randomUUID() }), prompt: "Make my ads", stopWhen: isStepCount(5) });

    const first = result.steps[0].toolResults[0];
    expect(first.toolName).toBe("generateAds");
    expect(first.output).toMatchObject({ ok: false, message: "Confirm the brand kit before generating ads", retryable: false });
    // The model saw that refusal as data in its next request.
    expect(JSON.stringify(seen[1].prompt)).toContain("Confirm the brand kit before generating ads");
    // Next step: the stop card. It has no execute, so the loop ends there, waiting for the user.
    expect(result.steps).toHaveLength(2);
    expect(result.steps[1].toolCalls.map((c) => c.toolName)).toEqual(["confirmBrandKit"]);
    expect(result.steps[1].toolResults).toHaveLength(0);
  });
});
