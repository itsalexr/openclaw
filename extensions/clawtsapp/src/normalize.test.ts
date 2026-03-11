import { describe, expect, it } from "vitest";
import {
  conversationIdFromTarget,
  looksLikeClawtsappTargetId,
  normalizeClawtsappTarget,
} from "./normalize.js";

describe("clawtsapp target normalization", () => {
  it("normalizes raw conversation ids", () => {
    expect(normalizeClawtsappTarget("123e4567-e89b-12d3-a456-426614174000")).toBe(
      "clawtsapp:123e4567-e89b-12d3-a456-426614174000",
    );
  });

  it("strips clawtsapp and conversation prefixes", () => {
    expect(normalizeClawtsappTarget("clawtsapp:conversation:abc")).toBe("clawtsapp:abc");
    expect(conversationIdFromTarget("conversation:abc")).toBe("abc");
  });

  it("detects id-like targets", () => {
    expect(looksLikeClawtsappTargetId("clawtsapp:abc")).toBe(true);
    expect(looksLikeClawtsappTargetId("conversation:abc")).toBe(true);
    expect(looksLikeClawtsappTargetId("123e4567-e89b-12d3-a456-426614174000")).toBe(true);
    expect(looksLikeClawtsappTargetId("not an id")).toBe(false);
  });
});
