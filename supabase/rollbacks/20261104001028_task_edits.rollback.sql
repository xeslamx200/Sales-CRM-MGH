-- Rollback of 20261104001028_task_edits: tasks go back to being editable by anyone who may update the row, and the edit history is dropped.
-- The history table is deleted with its rows: copy it first (select * from public.task_edits) if you want to keep it.
drop trigger tasks_edit_log on public.tasks;
drop trigger tasks_edit_guard on public.tasks;
drop function app.log_task_edit();
drop function app.guard_task_edit();
-- the immutability triggers go first, otherwise nothing can drop the rows
drop trigger task_edits_no_update on public.task_edits;
drop trigger task_edits_no_truncate on public.task_edits;
drop table public.task_edits;
