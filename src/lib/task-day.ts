/**
 * The tasks of one DAY, person by person (the admin's "what did everybody do today" view and its PDF).
 * A task belongs to the day twice over: the day it was CREATED (by whom: created_by) and the day it was COMPLETED (by whom: completed_by).
 * Pure functions: no database, no framework, so they are unit-tested.
 */

export type DayTaskRow = {
  id: string;
  status: "open" | "in_progress" | "completed" | "canceled";
  created_at: string;
  created_by: string;
  completed_at: string | null;
  completed_by: string | null;
};

export type DayBounds = { start: string; end: string };   // [start, end) as ISO instants

export type PersonDay = {
  userId: string;
  created: number;          // tasks this person created in the day
  createdCompleted: number; // … of which are completed now
  createdInProgress: number;
  createdOpen: number;
  createdCanceled: number;
  completed: number;        // tasks this person completed in the day (whenever they were created)
};

export type DaySummary = {
  people: PersonDay[];      // most active first
  created: number; createdCompleted: number; createdInProgress: number; createdOpen: number; createdCanceled: number;
  completed: number;
};

const inDay = (iso: string | null | undefined, b: DayBounds) => !!iso && Date.parse(iso) >= Date.parse(b.start) && Date.parse(iso) < Date.parse(b.end);

export const createdInDay = (r: Pick<DayTaskRow, "created_at">, b: DayBounds) => inDay(r.created_at, b);
export const completedInDay = (r: Pick<DayTaskRow, "completed_at" | "status">, b: DayBounds) => r.status === "completed" && inDay(r.completed_at, b);

export function summarizeDay(rows: DayTaskRow[], b: DayBounds, onlyUser?: string | null): DaySummary {
  const by = new Map<string, PersonDay>();
  const get = (id: string) => {
    let p = by.get(id);
    if (!p) { p = { userId: id, created: 0, createdCompleted: 0, createdInProgress: 0, createdOpen: 0, createdCanceled: 0, completed: 0 }; by.set(id, p); }
    return p;
  };
  for (const r of rows) {
    if (createdInDay(r, b) && (!onlyUser || r.created_by === onlyUser)) {
      const p = get(r.created_by);
      p.created++;
      if (r.status === "completed") p.createdCompleted++;
      else if (r.status === "in_progress") p.createdInProgress++;
      else if (r.status === "canceled") p.createdCanceled++;
      else p.createdOpen++;
    }
    if (completedInDay(r, b) && r.completed_by && (!onlyUser || r.completed_by === onlyUser)) get(r.completed_by).completed++;
  }
  const people = [...by.values()].sort((a, c) => (c.created + c.completed) - (a.created + a.completed) || a.userId.localeCompare(c.userId));
  const sum = (k: keyof Omit<PersonDay, "userId">) => people.reduce((n, p) => n + p[k], 0);
  return {
    people,
    created: sum("created"), createdCompleted: sum("createdCompleted"), createdInProgress: sum("createdInProgress"),
    createdOpen: sum("createdOpen"), createdCanceled: sum("createdCanceled"), completed: sum("completed"),
  };
}

/** "YYYY-MM-DD" that is a real calendar day, or null. */
export function validDay(s: string | null | undefined): string | null {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : null;
}
