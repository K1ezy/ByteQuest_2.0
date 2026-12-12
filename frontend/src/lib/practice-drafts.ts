import type { QuizQuestion } from "@/lib/types";

export function quizDraftKey(activityId: string): string {
  return `bytequest:quiz-answers:${activityId}`;
}

export function readQuizDraft(activityId: string, questions: readonly QuizQuestion[]): Record<string, string> {
  try {
    const saved: unknown = JSON.parse(window.sessionStorage.getItem(quizDraftKey(activityId)) ?? "null");
    if (!saved || typeof saved !== "object") return {};
    return Object.fromEntries(questions.flatMap(({ id, options }) => {
      const answer: unknown = Object.hasOwn(saved, id) ? Reflect.get(saved, id) : undefined;
      return options.some(({ key }) => key === answer) ? [[id, answer as string]] : [];
    }));
  } catch {
    return {};
  }
}

export function draftKey(userId: string, activityId: string): string {
  return `bytequest:draft:${userId}:${activityId}`;
}

export function readLocalDraft(userId: string, activityId: string): string | null {
  try {
    const raw = window.localStorage.getItem(draftKey(userId, activityId));
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (typeof value === "object" && value !== null && "source_code" in value &&
        typeof value.source_code === "string" && value.source_code.length <= 50_000) return value.source_code;
  } catch { /* Storage may be blocked or contain an invalid older entry. */ }
  return null;
}
