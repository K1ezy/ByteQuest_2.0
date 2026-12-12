import { exampleFailure } from "@/lib/coding-feedback";
import type { Evaluation } from "@/lib/types";

const suggestions = {
  compile: "Start with the first line named by the compiler. Run the sample in the editor to reproduce the error.",
  syntax: "Check the line named in the syntax error and the line above it for a missing bracket, quote, or colon.",
  runtime: "Check the operation that stopped your program. The last line of the error message can help you find it.",
  timeout: "Check that your loops end and that each loop makes progress toward its stopping condition.",
  output: "Run the example and compare your output with the expected output, including spaces and line breaks.",
  unknown: "Run a sample in the editor and check your code against the stated input and output requirements.",
};

export function SubmissionFeedback({ evaluation }: { evaluation: Evaluation }) {
  const examples = Array.isArray(evaluation.test_results)
    ? evaluation.test_results.filter((test) => test?.is_hidden === false)
    : [];
  const failed = examples.find((test) => test.passed === false);
  const cause = failed && exampleFailure(failed);
  const hidden = evaluation.hidden_summary;
  const examplesPassed = examples.length > 0 && examples.every(({ passed }) => passed === true)
    && hidden && Number.isInteger(hidden.passed) && Number.isInteger(hidden.total)
    && hidden.passed >= 0 && hidden.total > hidden.passed;
  const suggestion = cause ? suggestions[cause] : examplesPassed
    ? "The example cases passed. Try a boundary case allowed by the problem statement, such as the smallest permitted input."
    : suggestions.unknown;

  const errorText = failed?.compile_output || failed?.stderr;
  const message = (cause === "compile" || cause === "syntax" || cause === "runtime") &&
    typeof errorText === "string" && errorText.trim()
    ? errorText
    : undefined;
  const outputs = cause === "output" ? [
    { label: "Expected output", value: failed?.expected_stdout },
    { label: "Your output", value: failed?.stdout },
  ] : [];
  const hasOutput = outputs.some(({ value }) => typeof value === "string");

  return (
    <div className="submission-feedback">
      <h2>What to check first</h2>
      <p>{suggestion}</p>
      {(message || hasOutput) && (
        <details>
          <summary>View example case details</summary>
          {message && <pre tabIndex={0} aria-label="Example error message">{message}</pre>}
          {hasOutput && (
            <dl>
              {outputs.map(({ label, value }) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>
                    {typeof value !== "string" ? "Output unavailable." : value === "" ? "Nothing printed."
                      : <pre tabIndex={0} aria-label={label}>{value}</pre>}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </details>
      )}
    </div>
  );
}
