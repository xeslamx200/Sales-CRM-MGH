"use client";
import { useTransition } from "react";
import { History, MoreHorizontal, Pencil, Play, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CompleteTaskButton, EditTaskDialog } from "@/components/crm/record-actions";
import { FormDialog } from "@/components/app/dialogs";
import { useI18n } from "@/components/i18n-provider";
import { setTaskStatus } from "@/actions/work";
import { formatDateTime } from "@/lib/format.ts";
import type { Enums } from "@/types/database";

export type TaskEditRow = { id: number; editedAt: string; editedBy: string | null; old: Record<string, unknown>; new: Record<string, unknown> };
export type EditableTask = { id: string; title: string; description: string | null; priority: Enums<"priority_level">; dueAt: string };

export function TaskRowActions({
  id, status, editable, history, timeZone,
}: {
  id: string; status: Enums<"task_status">;
  /** The task's current values, when the viewer may edit it (its creator or a company admin) and it is still open. */
  editable?: EditableTask;
  /** The edits of the task: only passed to company admins; an empty list still shows nothing. */
  history?: TaskEditRow[];
  timeZone: string;
}) {
  const { t } = useI18n();
  const [pending, start] = useTransition();
  const open = status === "open" || status === "in_progress";
  const set = (s: "open" | "in_progress" | "canceled") =>
    start(async () => {
      const res = await setTaskStatus({ id, status: s });
      if (!res.ok) toast.error(res.error);
    });
  return (
    <div className="flex items-center justify-end gap-1">
      {history && history.length > 0 && <TaskHistoryButton history={history} timeZone={timeZone} />}
      {open && editable && (
        <EditTaskDialog task={editable} trigger={<Button variant="ghost" size="icon-sm" aria-label={t.tasks.edit} title={t.tasks.edit}><Pencil /></Button>} />
      )}
      {open && <CompleteTaskButton taskId={id} size="icon-sm" />}
      {open && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" disabled={pending} aria-label={t.common.actions}><MoreHorizontal /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {status === "open" && <DropdownMenuItem onSelect={() => set("in_progress")}><Play />{t.tasks.start}</DropdownMenuItem>}
            <DropdownMenuItem variant="destructive" onSelect={() => set("canceled")}><XCircle />{t.tasks.cancel}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

/** What changed in a task, edit by edit (newest first), for the company's admins. */
function TaskHistoryButton({ history, timeZone }: { history: TaskEditRow[]; timeZone: string }) {
  const { t, locale } = useI18n();
  const show = (field: string, v: unknown): string => {
    if (v === null || v === undefined || v === "") return t.tasks.emptyValue;
    if (field === "due_at") return formatDateTime(String(v), timeZone, locale);
    if (field === "priority") return t.enums.priority[v as Enums<"priority_level">] ?? String(v);
    return String(v);
  };
  const label = (f: string) => (t.tasks.fields as Record<string, string>)[f] ?? f;
  return (
    <FormDialog
      trigger={<Button variant="ghost" size="icon-sm" aria-label={`${t.tasks.history} (${history.length})`} title={`${t.tasks.history} (${history.length})`}><History /></Button>}
      title={t.tasks.history}
      description={t.tasks.historyHint}
      className="sm:max-w-xl"
    >
      {() => (
        <ol className="flex max-h-[60vh] flex-col gap-3 overflow-y-auto">
          {history.map((e) => (
            <li key={e.id} className="rounded-lg border p-3 text-sm">
              <p className="text-xs text-muted-foreground">
                {t.tasks.editedBy}: <span className="font-medium text-foreground">{e.editedBy ?? t.tasks.systemUser}</span> · {formatDateTime(e.editedAt, timeZone, locale)}
              </p>
              <ul className="mt-2 flex flex-col gap-2">
                {Object.keys(e.new).map((f) => (
                  <li key={f}>
                    <p className="text-xs font-medium">{label(f)}</p>
                    <p className="whitespace-pre-wrap break-words text-muted-foreground"><span className="text-xs">{t.tasks.before}:</span> {show(f, e.old[f])}</p>
                    <p className="whitespace-pre-wrap break-words"><span className="text-xs text-muted-foreground">{t.tasks.after}:</span> {show(f, e.new[f])}</p>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </FormDialog>
  );
}
