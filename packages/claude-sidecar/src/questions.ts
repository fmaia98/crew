export const ASK_TOOL = "AskUserQuestion";

export type Question = {
  question: string;
  header: string;
  multiSelect: boolean;
  options: { label: string; description: string }[];
};

const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

export function questionsOf(input: any): Question[] {
  const list = Array.isArray(input?.questions) ? input.questions : [];
  return list
    .slice(0, 4)
    .map((q: any) => ({
      question: text(q?.question, Infinity),
      header: text(q?.header, 40),
      multiSelect: q?.multiSelect === true,
      options: (Array.isArray(q?.options) ? q.options : [])
        .slice(0, 8)
        .map((o: any) => ({ label: text(o?.label, 200), description: text(o?.description, 1000) }))
        .filter((o: { label: string }) => o.label),
    }))
    .filter((q: Question) => q.question);
}

export function questionRequest(requestId: string, input: any, itemId?: string | null) {
  const questions = questionsOf(input);
  return {
    type: "approval_request",
    requestId,
    kind: "question",
    title: questions[0]?.question ?? "Claude has a question",
    detail: questions.length > 1 ? `and ${questions.length - 1} more` : "",
    questions,
    ...(itemId ? { itemId } : {}),
  };
}

export function answeredInput(input: any, answers: unknown): Record<string, unknown> {
  const asked = new Set(questionsOf(input).map((q) => q.question));
  const given: Record<string, string> = {};
  if (answers && typeof answers === "object") {
    for (const [q, a] of Object.entries(answers)) if (asked.has(q) && typeof a === "string" && a.trim()) given[q] = a;
  }
  return { ...input, answers: given };
}
