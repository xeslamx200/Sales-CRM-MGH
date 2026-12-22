/** Daily call log: the outcomes a salesperson picks (stored as the activity's outcome text). */
export const CALL_OUTCOMES = ["answered", "no_answer", "busy", "wrong_number", "interested", "call_back"] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];
/** A call's note (what the customer is interested in, problems, remarks) is kept in the activity's body. */
export const CALL_NOTE_MAX = 2000;
export const asCallOutcome = (v: unknown): CallOutcome | null => (CALL_OUTCOMES as readonly string[]).includes(v as string) ? (v as CallOutcome) : null;
