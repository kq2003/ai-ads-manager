// Test case 35 (Technical Design section 8): the model's history after a stop card.
import { describe, expect, it } from "vitest";
import { mergeIncoming, responseMessageId } from "./chat";

const user = { id: "u1", role: "user", text: "loopycases.com" };
const assistantWaiting = { id: "msg_a", role: "assistant", text: "confirmBrandKit: input-available" };
const assistantConfirmed = { id: "msg_a", role: "assistant", text: "confirmBrandKit: output-available" };

describe("mergeIncoming (35)", () => {
  it("appends a new user message", () => {
    const next = { id: "u2", role: "user", text: "only holiday cases" };
    expect(mergeIncoming([user, assistantWaiting], next)).toEqual([user, assistantWaiting, next]);
  });

  it("replaces the assistant message continued after a stop card, so it appears once", () => {
    const merged = mergeIncoming([user, assistantWaiting], assistantConfirmed);
    expect(merged).toEqual([user, assistantConfirmed]);
    expect(merged.filter((m) => m.id === "msg_a")).toHaveLength(1);
  });
});

describe("responseMessageId", () => {
  it("continues the last assistant message", () => {
    expect(responseMessageId([user, assistantConfirmed], () => "new")).toBe("msg_a");
  });
  it("starts a new message after a user message", () => {
    expect(responseMessageId([user], () => "msg_new")).toBe("msg_new");
  });
});
