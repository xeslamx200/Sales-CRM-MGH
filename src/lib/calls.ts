/** Daily call log: the outcomes a salesperson picks (stored as the activity's outcome text). */
export const CALL_OUTCOMES = ["answered", "no_answer", "busy", "wrong_number", "interested", "call_back"] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];
export const asCallOutcome = (v: unknown): CallOutcome | null => (CALL_OUTCOMES as readonly string[]).includes(v as string) ? (v as CallOutcome) : null;
