import type { Dictionary, Locale } from "@/i18n";
import { fmt } from "@/i18n";
import { asMeetingStatus, asStage, asStatus, isStopped } from "@/lib/software.ts";
import { formatDateTime } from "@/lib/format.ts";
import { cn } from "@/lib/utils";
import type { Json } from "@/types/database";

export type LogRow = { id: string; kind: string; meta: Json; createdAt: string; actor: string | null; subject?: string | null };

const SHOWN = 25;
const str = (m: Record<string, Json | undefined>, k: string): string => (typeof m[k] === "string" ? (m[k] as string) : "");

/** Who did what on the project, newest first: one line per change, written by the database whoever made it. */
export function ActivityLog({ rows, t, locale, tz }: { rows: LogRow[]; t: Dictionary; locale: Locale; tz: string }) {
  const l = t.software.log;
  const kinds = l.kinds as Record<string, string>;
  const fields = l.fields as Record<string, string>;
  const when = (v: string) => (v ? formatDateTime(v, tz, locale) : "—");

  const line = (r: LogRow): { text: string; extra?: string; tone?: string } => {
    const m = (r.meta && typeof r.meta === "object" && !Array.isArray(r.meta) ? r.meta : {}) as Record<string, Json | undefined>;
    const stage = str(m, "stage") ? t.software.stages[asStage(str(m, "stage"))] : "";
    const title = str(m, "title");
    const tpl = kinds[r.kind] ?? r.kind;
    switch (r.kind) {
      case "project.status": {
        const to = asStatus(str(m, "to"));
        return {
          text: fmt(tpl, { from: t.software.statuses[asStatus(str(m, "from"))], to: t.software.statuses[to] }),
          extra: str(m, "reason") && isStopped(to) ? fmt(l.reason, { reason: str(m, "reason") }) : undefined,
          tone: to === "canceled" ? "text-red-700" : undefined,
        };
      }
      case "project.updated": {
        const list = Array.isArray(m.fields) ? (m.fields as Json[]).filter((x): x is string => typeof x === "string").map((x) => fields[x] ?? x) : [];
        return { text: fmt(tpl, { fields: list.join(locale === "ar" ? "، " : ", ") }) };
      }
      case "stage.delivered": case "stage.reopened":
        return { text: fmt(tpl, { title: title ? `${stage} — «${title}»` : stage }) };
      case "item.added": case "item.deleted":
        return { text: fmt(tpl, { title, stage }) };
      case "file.added": case "file.deleted":
        return { text: fmt(tpl, { what: m.link === true ? l.linkWord : l.fileWord, title }), extra: stage || undefined };
      case "meeting.status":
      {
        const ms = asMeetingStatus(str(m, "to"));
        return { text: fmt(tpl, { date: when(str(m, "starts_at")), to: ms === "done" ? t.software.mDone : ms === "canceled" ? t.software.mCanceled : t.software.mPlanned }) };
      }
      case "meeting.added": case "meeting.moved": case "meeting.deleted":
        return { text: fmt(tpl, { date: when(str(m, "starts_at")) }), extra: title || undefined };
      case "team.assigned": case "team.removed":
        return { text: fmt(tpl, { name: r.subject ?? "—" }) };
      default:
        return { text: tpl };
    }
  };

  const item = (r: LogRow) => {
    const x = line(r);
    const old = (r.meta as Record<string, Json> | null)?.backfilled === true;
    return (
      <li key={r.id} className="flex gap-3 py-2">
        <span className="w-32 shrink-0 whitespace-nowrap text-xs text-muted-foreground tabular-nums"><bdi>{formatDateTime(r.createdAt, tz, locale)}</bdi></span>
        <div className="min-w-0 flex-1 text-sm">
          <span className="font-medium" dir="auto">{r.actor ?? l.system}</span>{" "}
          <span className={cn(x.tone)}>{x.text}</span>
          {old && <span className="ms-1 text-[11px] text-muted-foreground">({l.old})</span>}
          {x.extra && <p className="mt-0.5 whitespace-pre-wrap text-xs text-muted-foreground" dir="auto">{x.extra}</p>}
        </div>
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-2" data-testid="software-log">
      <p className="text-xs text-muted-foreground">{l.hint}</p>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">{l.empty}</p> : (
        <>
          <ul className="divide-y">{rows.slice(0, SHOWN).map(item)}</ul>
          {rows.length > SHOWN && (
            <details>
              <summary className="cursor-pointer text-sm text-primary hover:underline">{fmt(l.more, { n: rows.length })}</summary>
              <ul className="divide-y">{rows.slice(SHOWN).map(item)}</ul>
            </details>
          )}
        </>
      )}
    </div>
  );
}
