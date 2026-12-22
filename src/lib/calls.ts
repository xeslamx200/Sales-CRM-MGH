/** Daily call log: the outcomes a salesperson picks (stored as the activity's outcome text). */
export const CALL_OUTCOMES = ["answered", "no_answer", "busy", "wrong_number", "interested", "call_back"] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];
/** A call's note (what the customer is interested in, problems, remarks) is kept in the activity's body. */
export const CALL_NOTE_MAX = 2000;
export const asCallOutcome = (v: unknown): CallOutcome | null => (CALL_OUTCOMES as readonly string[]).includes(v as string) ? (v as CallOutcome) : null;

/** Badge colours per outcome: interested green, answered / call back blue, the rest neutral. */
export const CALL_OUTCOME_TONE: Record<CallOutcome, string> = {
  interested: "border-emerald-200 bg-emerald-50 text-emerald-800",
  answered: "border-sky-200 bg-sky-50 text-sky-800",
  call_back: "border-sky-200 bg-sky-50 text-sky-800",
  no_answer: "border-border bg-muted text-muted-foreground",
  busy: "border-border bg-muted text-muted-foreground",
  wrong_number: "border-border bg-muted text-muted-foreground",
};
