import { notFound } from "next/navigation";
import { MessageSquareText, Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/app/page-header";
import { EmptyState } from "@/components/app/states";
import { StatusBadge } from "@/components/app/status-badge";
import { getViewer, isAnyManager, isManagerOf } from "@/server/auth/viewer";
import { createClient } from "@/server/supabase/server";
import { parseFiles } from "@/server/whatsapp/quick-replies";
import { fmt } from "@/i18n";
import { asTextPosition } from "@/lib/quick-replies.ts";
import { QuickReplyDialog } from "./quick-reply-editor";
import { DeleteQuickReply } from "./delete-button";

/** The company's ready messages: admins and managers prepare them here, every salesperson picks them in the inbox. */
export default async function QuickRepliesPage() {
  const viewer = await getViewer();
  if (!isAnyManager(viewer)) notFound();
  const { t } = viewer;
  const companies = viewer.companies.filter((c) => viewer.scopeCompanyIds.includes(c.id) && isManagerOf(viewer, c.id));
  const supabase = await createClient();
  const { data, error } = await supabase.from("quick_replies")
    .select("id, company_id, title, body, attachments, text_position, is_active")
    .in("company_id", companies.map((c) => c.id)).order("is_active", { ascending: false }).order("title");
  if (error) throw error;
  const companyName = new Map(companies.map((c) => [c.id, c.name]));
  const options = companies.map((c) => ({ value: c.id, label: c.name }));

  return (
    <>
      <PageHeader
        title={t.quickReplies.title}
        description={t.quickReplies.hint}
        actions={companies.length > 0 && (
          <QuickReplyDialog companies={options} trigger={<Button><Plus />{t.quickReplies.newReply}</Button>} />
        )}
      />
      {(data ?? []).length === 0 ? <EmptyState icon={MessageSquareText} title={t.quickReplies.empty} /> : (
        <div className="relative min-w-0 max-w-full overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr>
                {[t.quickReplies.name, ...(companies.length > 1 ? [t.common.company] : []), t.quickReplies.contains, t.common.status].map((h) => (
                  <th key={h} className="px-3 py-2 text-start font-medium">{h}</th>
                ))}
                <th className="w-24 px-3 py-2"><span className="sr-only">{t.common.actions}</span></th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {(data ?? []).map((q) => {
                const files = parseFiles(q.attachments);
                return (
                  <tr key={q.id} className="align-top">
                    <td className={q.is_active ? "px-3 py-2 font-medium" : "px-3 py-2 text-muted-foreground"} dir="auto">{q.title}</td>
                    {companies.length > 1 && <td className="px-3 py-2">{companyName.get(q.company_id)}</td>}
                    <td className="max-w-md px-3 py-2">
                      {q.body && <p className="line-clamp-2 whitespace-pre-wrap text-muted-foreground" dir="auto">{q.body}</p>}
                      <p className="text-xs text-muted-foreground">{files.length > 0 ? fmt(t.quickReplies.filesCount, { count: files.length }) : t.quickReplies.textOnly}</p>
                    </td>
                    <td className="px-3 py-2">
                      <StatusBadge tone={q.is_active ? "success" : "neutral"}>{q.is_active ? t.common.active : t.quickReplies.inactive}</StatusBadge>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-1">
                        <QuickReplyDialog
                          companies={options}
                          reply={{ id: q.id, companyId: q.company_id, title: q.title, body: q.body, isActive: q.is_active, files, textPosition: asTextPosition(q.text_position) }}
                          trigger={<Button variant="ghost" size="icon-sm" aria-label={`${t.quickReplies.editReply}: ${q.title}`}><Pencil /></Button>}
                        />
                        <DeleteQuickReply id={q.id} title={q.title} />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
