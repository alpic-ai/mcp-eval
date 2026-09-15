import _ from "lodash";

export type ExpectedToolCall = {
  toolName: string;
  parameters: Record<string, unknown>;
};

export type PassedResult = { status: "passed" };

export type ErrorResult = { status: "error"; errorMessage: string };

export type MessageMismatch = {
  type: "message";
  expected: "tool_call";
  actual: string;
};
export type ToolMismatch = { type: "tool"; expected: string; actual: string };
export type ParametersMismatch = {
  type: "parameters";
  expected: Record<string, unknown>;
  actual: Record<string, unknown>;
};

export type FailedResult = { status: "failed" } & (
  | MessageMismatch
  | ToolMismatch
  | ParametersMismatch
);

export type AssertionResult = PassedResult | FailedResult | ErrorResult;

type ToolFunction = { name: string; arguments: string };

// Loose shape compatible with OpenAI's ChatCompletionMessageToolCall union
// (function tool calls carry `function`; custom tool calls do not).
type ToolCall = {
  type: string;
  function?: ToolFunction;
};

export type AssistantMessage = {
  content?: string | null;
  tool_calls?: ToolCall[] | null;
};

/**
 * Score a single assistant message against the expected tool call.
 *
 * Extracted as a pure function (no network, no `this`) so the evaluation logic
 * can be unit-tested independently of the OpenAI call.
 *
 * @param options.exactParameters when true, the assistant's parameters must
 *   match the expected set exactly (no extra keys). Defaults to the historical
 *   subset behaviour so existing suites keep their scores.
 */
export function scoreAssistantMessage(
  message: AssistantMessage,
  expected: ExpectedToolCall,
  options: { exactParameters?: boolean } = {}
): AssertionResult {
  const functionCalls = (message.tool_calls ?? []).filter(
    (call): call is ToolCall & { function: ToolFunction } =>
      call.type === "function" && call.function != null
  );

  if (functionCalls.length === 0) {
    return {
      status: "failed",
      type: "message",
      // The model answered with text instead of calling a tool.
      actual: message.content ?? "",
      expected: "tool_call",
    };
  }

  // Consider every returned tool call, not just the first one: assistants
  // routinely emit the expected call as a parallel or secondary call
  // (especially once the extra assistant tools are injected). Looking only at
  // index 0 falsely marks those as wrong-tool / no-tool.
  const callsToExpectedTool = functionCalls.filter(
    (call) => call.function.name === expected.toolName
  );

  if (callsToExpectedTool.length === 0) {
    return {
      status: "failed",
      type: "tool",
      actual: functionCalls[0].function.name,
      expected: expected.toolName,
    };
  }

  let lastParameters: Record<string, unknown> = {};
  for (const call of callsToExpectedTool) {
    let parameters: Record<string, unknown>;
    try {
      parameters = JSON.parse(call.function.arguments);
    } catch (error) {
      // Malformed arguments must surface as a scored error, never as an
      // unhandled throw that aborts the whole run.
      return {
        status: "error",
        errorMessage: `Failed to parse arguments for tool "${
          call.function.name
        }": ${error instanceof Error ? error.message : String(error)}`,
      };
    }

    lastParameters = parameters;
    if (parametersMatch(expected.parameters, parameters, options.exactParameters)) {
      return { status: "passed" };
    }
  }

  return {
    status: "failed",
    type: "parameters",
    actual: lastParameters,
    expected: expected.parameters,
  };
}

function parametersMatch(
  expected: Record<string, unknown>,
  actual: Record<string, unknown>,
  exact = false
): boolean {
  const everyExpectedKeyMatches = Object.entries(expected).every(
    ([key, value]) => _.isEqual(actual[key], value)
  );
  if (!everyExpectedKeyMatches) {
    return false;
  }
  if (!exact) {
    // Historical behaviour: subset match (extra parameters are tolerated).
    return true;
  }
  // Opt-in exact match: reject calls that carry extra/hallucinated parameters.
  return Object.keys(actual).every((key) => key in expected);
}
