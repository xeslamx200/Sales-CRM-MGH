import { test } from "node:test";
import assert from "node:assert/strict";
import { summarizeDay, summarizeDue, validDay, type DayTaskRow } from "../../src/lib/task-day.ts";

const day = { start: "2026-12-03T22:00:00.000Z", end: "2026-12-04T22:00:00.000Z" };   // 4 Dec in Cairo (UTC+2)
const t = (id: string, o: Partial<DayTaskRow> = {}): DayTaskRow => ({ id, status: "open", created_at: "2026-12-04T08:00:00Z", created_by: "ann", completed_at: null, completed_by: null, ...o });

test("a day counts what each person created and what each person completed", () => {
  const rows = [
    t("1", { status: "completed", completed_at: "2026-12-04T10:00:00Z", completed_by: "ann" }),
    t("2", { status: "in_progress" }),
    t("3", { created_by: "bob" }),
    t("4", { created_by: "bob", status: "canceled" }),
    t("5", { created_at: "2026-12-01T08:00:00Z", created_by: "bob", status: "completed", completed_at: "2026-12-04T09:00:00Z", completed_by: "bob" }),
    t("6", { created_at: "2026-12-01T08:00:00Z", created_by: "ann" }),
  ];
  const s = summarizeDay(rows, day);
  const ann = s.people.find((p) => p.userId === "ann")!, bob = s.people.find((p) => p.userId === "bob")!;
  assert.deepEqual([ann.created, ann.createdCompleted, ann.createdInProgress, ann.completed], [2, 1, 1, 1]);
  assert.deepEqual([bob.created, bob.createdOpen, bob.createdCanceled, bob.completed], [2, 1, 1, 1]);
  assert.deepEqual([s.created, s.completed], [4, 2]);
  assert.equal(s.created, s.createdCompleted + s.createdInProgress + s.createdOpen + s.createdCanceled);
});

test("the day's edges follow the company's day: the end is not part of it", () => {
  const s = summarizeDay([t("a", { created_at: "2026-12-03T22:00:00.000Z" }), t("b", { created_at: "2026-12-04T22:00:00.000Z" }), t("c", { created_at: "2026-12-03T21:59:59Z" })], day);
  assert.equal(s.created, 1);
});

test("choosing a person leaves only their numbers", () => {
  const rows = [t("1"), t("2", { created_by: "bob" }), t("3", { created_by: "bob", status: "completed", completed_at: "2026-12-04T09:00:00Z", completed_by: "ann" })];
  const s = summarizeDay(rows, day, "ann");
  assert.deepEqual([s.people.length, s.created, s.completed], [1, 1, 1]);
});

test("a completed task whose completion time is outside the day is not counted as done that day", () => {
  const s = summarizeDay([t("1", { status: "completed", completed_at: "2026-12-05T09:00:00Z", completed_by: "ann" })], day);
  assert.equal(s.completed, 0);
  assert.equal(s.createdCompleted, 1);
});

test("validDay accepts real days only", () => {
  assert.equal(validDay("2026-12-04"), "2026-12-04");
  for (const bad of ["2026-02-30", "2026-13-01", "12/04/2026", "", null, undefined, "2026-12-4"]) assert.equal(validDay(bad), null);
});

test("by due date: tasks count on the day they are dated, per assignee, whenever they were logged or finished", () => {
  const b = { start: "2026-12-09T00:00:00.000Z", end: "2026-12-10T00:00:00.000Z" };
  const due = "2026-12-09T12:00:00.000Z";
  const s = summarizeDue([
    { status: "completed", due_at: due, assigned_to: "a" },
    { status: "open", due_at: due, assigned_to: "a" },
    { status: "canceled", due_at: due, assigned_to: null },
    { status: "completed", due_at: "2026-12-10T00:00:00.000Z", assigned_to: "a" },
    { status: "open", due_at: null, assigned_to: "a" },
  ], b);
  assert.deepEqual([s.total, s.completed, s.open, s.canceled], [3, 1, 1, 1]);
  assert.deepEqual(s.people.map((p) => [p.userId, p.total]), [["a", 2], ["", 1]]);
  assert.equal(summarizeDue([{ status: "open", due_at: due, assigned_to: "a" }], b, "z").total, 0);
});

test("by due date: a task with no due date counts on the day it was added", () => {
  const b = { start: "2026-12-14T00:00:00.000Z", end: "2026-12-15T00:00:00.000Z" };
  const s = summarizeDue([
    { status: "completed", due_at: null, created_at: "2026-12-14T20:36:00.000Z", assigned_to: "r" },
    { status: "completed", due_at: null, created_at: "2026-12-15T08:00:00.000Z", assigned_to: "r" },
    { status: "completed", due_at: "2026-12-13T10:00:00.000Z", created_at: "2026-12-14T09:00:00.000Z", assigned_to: "r" },
  ], b);
  assert.equal(s.total, 1);
});
