import { CalendarClock, CircleCheck, CirclePause, CirclePlay, CircleX, FileText, FolderPlus, Link2, MessageCircle, PhoneCall } from "lucide-react";
import { fmt, type Dictionary, type Locale } from "@/i18n";
import { asCallOutcome, CALL_OUTCOME_TONE } from "@/lib/calls.ts";
import { asMeetingStatus, asStage, asStatus, isStopped } from "@/lib/software.ts";
import { formatDateTime } from "@/lib/format.ts";
import { StatusBadge } from "@/components/app/status-badge";
import { cn } from "@/lib/utils";

export type StoryRow = { at: string; kind: string; title: string | null; detail: string | null; stage: string | null; actor: string | null };

type Node = { icon: React.ElementType; ring: string; label: React.ReactNode; body?: React.ReactNode; badge?: React.ReactNode; dashed?: boolean };

/** How many steps are drawn before the rest folds away (a long call history would bury the project's own steps). */
const SHOWN = 40;

/**
 * The project's story as a top-to-bottom flow chart: the client's first chat and calls, the project being opened, meetings, files, stages
 * delivered and stops, each a box joined to the next by an arrow, in date order. Meetings still ahead are drawn dashed.
 */
export function ProjectStory({ rows, t, locale, tz, hasContact }: { rows: StoryRow[]; t: Dictionary; locale: Locale; tz: string; hasContact: boolean }) {
  const s = t.software.story;
  const node = (r: StoryRow): Node => {
    switch (r.kind) {
      case "whatsapp":
        return { icon: MessageCircle, ring: "bg-emerald-50 text-emerald-700 border-emerald-200", label: s.whatsapp };
      case "call": {
        const o = asCallOutcome(r.title);
        return {
          icon: PhoneCall, ring: "bg-sky-50 text-sky-700 border-sky-200", label: s.call,
          badge: o ? <StatusBadge tone={CALL_OUTCOME_TONE[o] as never}>{t.calls.outcomes[o]}</StatusBadge> : null,
          body: r.detail ? <p className="line-clamp-3 whitespace-pre-wrap" dir="auto">{r.detail}</p> : null,
        };
      }
      case "created":
        return { icon: FolderPlus, ring: "bg-primary/10 text-primary border-primary/20", label: s.created, body: r.title ? <span dir="auto">{r.title}</span> : null };
      case "meeting": {
        const ahead = r.detail === "upcoming";   // the database marks a planned meeting still ahead
        const st = asMeetingStatus(r.detail);
        return {
          icon: CalendarClock, ring: "bg-violet-50 text-violet-700 border-violet-200", label: s.meeting, dashed: ahead,
          badge: <StatusBadge tone={st === "done" ? "success" : st === "canceled" ? "neutral" : "info"}>{ahead ? s.upcoming : st === "done" ? t.software.mDone : st === "canceled" ? t.software.mCanceled : t.software.mPlanned}</StatusBadge>,
          body: r.title ? <span dir="auto">{r.title}</span> : null,
        };
      }
      case "file":
        return {
          icon: r.detail === "link" ? Link2 : FileText, ring: "bg-amber-50 text-amber-800 border-amber-200", label: r.detail === "link" ? s.link : s.file,
          badge: r.stage ? <StatusBadge>{t.software.stages[asStage(r.stage)]}</StatusBadge> : null,
          body: r.title ? <span dir="auto">{r.title}</span> : null,
        };
      case "stage":
        return {
          icon: CircleCheck, ring: "bg-emerald-50 text-emerald-700 border-emerald-200", label: s.stage,
          badge: r.stage ? <StatusBadge tone="success">{t.software.stages[asStage(r.stage)]}</StatusBadge> : null,
          body: r.title ? <span dir="auto">{r.title}</span> : null,
        };
      case "status": {
        const to = asStatus(r.title);
        const from = r.stage ? asStatus(r.stage) : null;
        const resumed = from !== null && isStopped(from) && !isStopped(to);
        return {
          icon: to === "canceled" ? CircleX : to === "on_hold" ? CirclePause : resumed ? CirclePlay : CircleCheck,
          ring: to === "canceled" ? "bg-red-50 text-red-700 border-red-200" : to === "on_hold" ? "bg-muted text-muted-foreground border-border" : "bg-primary/10 text-primary border-primary/20",
          label: s.status,
          badge: <StatusBadge tone={to === "canceled" ? "danger" : to === "on_hold" ? "neutral" : "primary"}>{from ? `${t.software.statuses[from]} ${locale === "ar" ? "←" : "→"} ` : ""}{t.software.statuses[to]}</StatusBadge>,
          body: r.detail ? <p className="whitespace-pre-wrap" dir="auto">{r.detail}</p> : null,
        };
      }
      default:
        return { icon: FileText, ring: "bg-muted text-muted-foreground border-border", label: r.kind };
    }
  };

  const step = (r: StoryRow, i: number, last: boolean) => {
    const n = node(r);
    const Icon = n.icon;
    return (
      <li key={`${r.kind}-${r.at}-${i}`} className="relative flex gap-3 pb-5 last:pb-0">
        {!last && (
          <span aria-hidden className="absolute start-[17px] top-9 bottom-0 flex w-0.5 flex-col items-center bg-border">
            <span className="absolute -bottom-0.5 size-0 border-x-[5px] border-t-[6px] border-x-transparent border-t-border" />
          </span>
        )}
        <span className={cn("relative z-10 flex size-9 shrink-0 items-center justify-center rounded-full border", n.ring, n.dashed && "border-dashed")}><Icon className="size-4" /></span>
        <div className={cn("min-w-0 flex-1 rounded-lg border bg-card px-3 py-2", n.dashed && "border-dashed")}>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-medium">{n.label}</span>
            {n.badge}
            <span className="ms-auto text-xs text-muted-foreground tabular-nums"><bdi>{formatDateTime(r.at, tz, locale)}</bdi></span>
          </div>
          {n.body && <div className="mt-1 text-sm text-foreground/90">{n.body}</div>}
          {r.actor && <p className="mt-1 text-xs text-muted-foreground" dir="auto">{r.actor}</p>}
        </div>
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-3" data-testid="software-story">
      <p className="text-xs text-muted-foreground">{s.hint}</p>
      {!hasContact && <p className="rounded-md bg-muted/60 px-2 py-1 text-xs text-muted-foreground">{s.noContact}</p>}
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">{s.empty}</p> : (
        <>
          <ol>{rows.slice(0, SHOWN).map((r, i) => step(r, i, i === Math.min(rows.length, SHOWN) - 1))}</ol>
          {rows.length > SHOWN && (
            <details className="group">
              <summary className="cursor-pointer text-sm text-primary hover:underline">{fmt(s.more, { n: rows.length })}</summary>
              <ol className="mt-3">{rows.slice(SHOWN).map((r, i) => step(r, SHOWN + i, SHOWN + i === rows.length - 1))}</ol>
            </details>
          )}
        </>
      )}
    </div>
  );
}
