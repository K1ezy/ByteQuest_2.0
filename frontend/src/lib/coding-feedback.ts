import type { EvaluationTestResult } from "@/lib/types";

// Python syntax errors can arrive with a runtime-error status.
export function exampleFailure(test: EvaluationTestResult) {
  if (test.compile_output || test.error_category === "syntax_error") return "compile";
  if (/^(SyntaxError|IndentationError|TabError)\b/m.test(test.stderr || "")) return "syntax";
  if (test.error_category === "runtime_error") return "runtime";
  if (test.error_category === "timeout") return "timeout";
  if (test.error_category === "logic_error") return "output";
  return "unknown";
}
