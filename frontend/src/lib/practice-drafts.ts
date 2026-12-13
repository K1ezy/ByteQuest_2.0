import type { QuizQuestion } from "@/lib/types";

type QuizDraft = {
  answers: Record<string, string>;
  submissionKey?: string;
};

function quizDraftKey(userId: string, activityId: string): string {
  return `bytequest:quiz-answers:${userId}:${activityId}`;
}

export function readQuizDraft(userId: string, activityId: string, questions: readonly QuizQuestion[]): QuizDraft {
  try {
    const saved: unknown = JSON.parse(window.sessionStorage.getItem(quizDraftKey(userId, activityId)) ?? "null");
    if (!saved || typeof saved !== "object" || !("answers" in saved)) return { answers: {} };
    const stored = saved.answers;
    if (!stored || typeof stored !== "object") return { answers: {} };
    const answers = Object.fromEntries(questions.flatMap(({ id, options }) => {
      const answer: unknown = Object.hasOwn(stored, id) ? Reflect.get(stored, id) : undefined;
      return options.some(({ key }) => key === answer) ? [[id, answer as string]] : [];
    }));
    const key = "submissionKey" in saved ? saved.submissionKey : undefined;
    const answersUnchanged = Object.keys(answers).length === questions.length &&
      Object.keys(stored).length === questions.length;
    return {
      answers,
      submissionKey: answersUnchanged && typeof key === "string" && key.length >= 8 && key.length <= 100
        ? key : undefined,
    };
  } catch {
    return { answers: {} };
  }
}

export function saveQuizDraft(userId: string, activityId: string, draft: QuizDraft | null): void {
  try {
    const key = quizDraftKey(userId, activityId);
    if (draft) window.sessionStorage.setItem(key, JSON.stringify(draft));
    else window.sessionStorage.removeItem(key);
  } catch { /* The current quiz can still be completed without storage. */ }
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
