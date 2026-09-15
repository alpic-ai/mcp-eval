import { describe, expect, it } from "vitest";
import { scoreAssistantMessage } from "../src/scoring.js";

const fnCall = (name: string, args: unknown) => ({
  id: `call_${name}`,
  type: "function" as const,
  function: { name, arguments: JSON.stringify(args) },
});

describe("scoreAssistantMessage", () => {
  const expected = {
    toolName: "search",
    parameters: { query: "invoices" },
  };

  it("passes when the expected tool is called with the expected parameters", () => {
    const result = scoreAssistantMessage(
      { tool_calls: [fnCall("search", { query: "invoices" })] },
      expected
    );
    expect(result).toEqual({ status: "passed" });
  });

  it("passes when the expected tool is a secondary/parallel call, not the first", () => {
    // Assistants routinely emit the expected call alongside another tool.
    // Inspecting only tool_calls[0] would mark this as a wrong-tool failure.
    const result = scoreAssistantMessage(
      {
        tool_calls: [
          fnCall("web_search", { query: "invoices" }),
          fnCall("search", { query: "invoices" }),
        ],
      },
      expected
    );
    expect(result).toEqual({ status: "passed" });
  });

  it("fails as a message mismatch when no tool is called", () => {
    const result = scoreAssistantMessage(
      { content: "Here is a plain text answer." },
      expected
    );
    expect(result).toEqual({
      status: "failed",
      type: "message",
      actual: "Here is a plain text answer.",
      expected: "tool_call",
    });
  });

  it("fails as a tool mismatch when none of the calls target the expected tool", () => {
    const result = scoreAssistantMessage(
      { tool_calls: [fnCall("web_search", { query: "invoices" })] },
      expected
    );
    expect(result).toEqual({
      status: "failed",
      type: "tool",
      actual: "web_search",
      expected: "search",
    });
  });

  it("fails as a parameters mismatch when the expected key has the wrong value", () => {
    const result = scoreAssistantMessage(
      { tool_calls: [fnCall("search", { query: "receipts" })] },
      expected
    );
    expect(result).toMatchObject({ status: "failed", type: "parameters" });
  });

  it("tolerates extra parameters by default (subset matching)", () => {
    const result = scoreAssistantMessage(
      { tool_calls: [fnCall("search", { query: "invoices", limit: 10 })] },
      expected
    );
    expect(result).toEqual({ status: "passed" });
  });

  it("rejects extra parameters under exact matching", () => {
    const result = scoreAssistantMessage(
      { tool_calls: [fnCall("search", { query: "invoices", limit: 10 })] },
      expected,
      { exactParameters: true }
    );
    expect(result).toMatchObject({ status: "failed", type: "parameters" });
  });

  it("returns a scored error (never throws) on malformed tool-call arguments", () => {
    const result = scoreAssistantMessage(
      {
        tool_calls: [
          { id: "x", type: "function", function: { name: "search", arguments: "{not json" } },
        ],
      },
      expected
    );
    expect(result.status).toBe("error");
  });
});
