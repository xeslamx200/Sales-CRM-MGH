import { notFound } from "next/navigation";
import { Bot, Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/app/page-header";
import { EmptyState } from "@/components/app/states";
import { StatusBadge, type Tone } from "@/components/app/status-badge";
import { getViewer, isAdminOf, isAnyManager, isManagerOf } from "@/server/auth/viewer";
import { createClient } from "@/server/supabase/server";
import { formatDateTime } from "@/lib/format";
import { AccountControls } from "./account-controls";
import { DeleteKnowledge, KnowledgeDialog } from "./knowledge";
import { Playground } from "./playground";

const RUN_TONE: Record<string, Tone> = { replied: "success", handoff: "warning", skipped: "neutral", error: "danger", running: "info" };

/** The AI agent: the switch per number, what it knows, a place to try it, and what it did. Admins and managers only. */
export default async function AiAgentPage() {
  const viewer = await getViewer();
  if (!isAnyManager(viewer)) notFound();
  const { t, locale } = viewer;
  const companies = viewer.companies.filter((c) => viewer.scopeCompanyIds.includes(c.id) && !c.isSandbox && isManagerOf(viewer, c.id));
  const ids = companies.map((c) => c.id);
  const options = companies.map((c) => ({ value: c.id, label: c.name }));
  const companyName = new Map(companies.map((c) => [c.id, c.name]));
  const supabase = await createClient();

  const [numbers, knowledge, tests, runs] = await Promise.all([
    supabase.rpc("ai_agent_numbers"),
    supabase.from("ai_agent_knowledge").select("id, company_id, title, content, kind, is_active").in("company_id", ids).order("kind").order("title"),
    supabase.from("ai_agent_test_conversations")
      .select("conversation_id, conversation:conversations!ai_agent_test_conversations_conversation_id_fkey(company_id, contact:contacts!conversations_contact_id_fkey(full_name), account:whatsapp_accounts!conversations_whatsapp_account_id_fkey(display_name))"),
    supabase.from("ai_agent_runs")
      .select("id, created_at, status, error_code, reply_preview, conversation:conversations!ai_agent_runs_conversation_id_fkey(company_id, contact:contacts!conversations_contact_id_fkey(full_name))")
      .order("created_at", { ascending: false }).limit(25),
  ]);
  const nums = (numbers.data ?? []).filter((n) => ids.includes(n.company_id));
  const statusLabel: Record<string, string> = {
    replied: t.aiAgent.statusReplied, handoff: t.aiAgent.statusHandoff, skipped: t.aiAgent.statusSkipped, error: t.aiAgent.statusError, running: t.aiAgent.statusRunning,
  };
  const tz = companies[0]?.timezone ?? "UTC";
  // the playground starts on the company being worked in, else the one that has information (trying a company with none is a common mix-up)
  const items = (id: string) => (knowledge.data ?? []).filter((k) => k.company_id === id && k.is_active).length;
  const defaultCompanyId = (viewer.activeCompany && companies.some((c) => c.id === viewer.activeCompany!.id) ? viewer.activeCompany.id : null)
    ?? [...companies].sort((a, b) => items(b.id) - items(a.id))[0]?.id ?? "";

  return (
    <>
      <PageHeader title={t.aiAgent.title} description={t.aiAgent.hint} />
      <div className="flex flex-col gap-8">
        <section className="flex flex-col gap-3">
          <div>
            <h2 className="text-base font-semibold">{t.aiAgent.numbers}</h2>
            <p className="text-sm text-muted-foreground">{t.aiAgent.numbersHint}</p>
          </div>
          {nums.length === 0 ? <EmptyState icon={Bot} title={t.aiAgent.noNumbers} /> : (
            <ul className="flex flex-col gap-2">
              {nums.map((n) => {
                return (
                  <li key={n.id} className="flex flex-col gap-2 rounded-lg border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="font-medium" dir="auto">{n.display_name}</p>
                      <p className="text-xs text-muted-foreground">{companyName.get(n.company_id)}{n.phone_e164 ? <> · <span dir="ltr">{n.phone_e164}</span></> : null}</p>
                    </div>
                    <AccountControls accountId={n.id} enabled={n.enabled} testMode={n.test_mode} canGoLive={isAdminOf(viewer, n.company_id)} />
                  </li>
                );
              })}
            </ul>
          )}
          <div className="rounded-lg border border-dashed p-3">
            <h3 className="text-sm font-medium">{t.aiAgent.testChats}</h3>
            <p className="mb-2 text-xs text-muted-foreground">{t.aiAgent.testChatsHint}</p>
            {(tests.data ?? []).length === 0 ? <p className="text-sm text-muted-foreground">{t.aiAgent.noTestChats}</p> : (
              <ul className="flex flex-wrap gap-2">
                {(tests.data ?? []).map((x) => (
                  <li key={x.conversation_id}><StatusBadge tone="info"><span dir="auto">{x.conversation?.contact?.full_name ?? "—"}</span> · <span dir="auto">{x.conversation?.account?.display_name ?? ""}</span></StatusBadge></li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold">{t.aiAgent.knowledge}</h2>
              <p className="max-w-2xl text-sm text-muted-foreground">{t.aiAgent.knowledgeHint}</p>
            </div>
            <KnowledgeDialog companies={options} trigger={<Button><Plus />{t.aiAgent.newKnowledge}</Button>} />
          </div>
          {(knowledge.data ?? []).length === 0 ? <EmptyState icon={Bot} title={t.aiAgent.knowledgeEmpty} /> : (
            <ul className="flex flex-col gap-2">
              {(knowledge.data ?? []).map((k) => (
                <li key={k.id} className="flex items-start justify-between gap-2 rounded-lg border bg-card p-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-medium" dir="auto">
                      {k.title}
                      <StatusBadge tone={k.kind === "rule" ? "primary" : "info"}>{k.kind === "rule" ? t.aiAgent.kindRule : t.aiAgent.kindInfo}</StatusBadge>
                      {!k.is_active && <StatusBadge>{t.quickReplies.inactive}</StatusBadge>}
                      {companies.length > 1 && <span className="text-xs font-normal text-muted-foreground">{companyName.get(k.company_id)}</span>}
                    </p>
                    <p className="line-clamp-2 whitespace-pre-wrap text-sm text-muted-foreground" dir="auto">{k.content}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <KnowledgeDialog
                      companies={options}
                      item={{ id: k.id, companyId: k.company_id, title: k.title, content: k.content, kind: k.kind === "rule" ? "rule" : "info", isActive: k.is_active }}
                      trigger={<Button variant="ghost" size="icon-sm" aria-label={`${t.aiAgent.editKnowledge}: ${k.title}`}><Pencil /></Button>}
                    />
                    <DeleteKnowledge id={k.id} title={k.title} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="flex flex-col gap-3">
          <div>
            <h2 className="text-base font-semibold">{t.aiAgent.playground}</h2>
            <p className="text-sm text-muted-foreground">{t.aiAgent.playgroundHint}</p>
          </div>
          <Playground companies={options.map((o) => ({ ...o, items: (knowledge.data ?? []).filter((k) => k.company_id === o.value && k.is_active).length }))} defaultCompanyId={defaultCompanyId} />
        </section>

        <section className="flex flex-col gap-3">
          <h2 className="text-base font-semibold">{t.aiAgent.runs}</h2>
          {(runs.data ?? []).length === 0 ? <p className="text-sm text-muted-foreground">{t.aiAgent.runsEmpty}</p> : (
            <div className="relative min-w-0 max-w-full overflow-x-auto rounded-lg border bg-card">
              <table className="w-full text-sm">
                <thead className="bg-muted/50">
                  <tr>{[t.aiAgent.colWhen, t.aiAgent.colCustomer, t.aiAgent.colResult, t.aiAgent.colDetail].map((h) => <th key={h} className="px-3 py-2 text-start font-medium">{h}</th>)}</tr>
                </thead>
                <tbody className="divide-y">
                  {(runs.data ?? []).map((r) => (
                    <tr key={r.id} className="align-top">
                      <td className="whitespace-nowrap px-3 py-2">{formatDateTime(r.created_at, tz, locale)}</td>
                      <td className="px-3 py-2" dir="auto">{r.conversation?.contact?.full_name ?? "—"}</td>
                      <td className="px-3 py-2"><StatusBadge tone={RUN_TONE[r.status] ?? "neutral"}>{statusLabel[r.status] ?? r.status}</StatusBadge></td>
                      <td className="max-w-md px-3 py-2 text-muted-foreground">
                        {r.error_code && <span dir="ltr" className="block text-xs">{r.error_code}</span>}
                        {r.reply_preview && <span className="line-clamp-2 whitespace-pre-wrap" dir="auto">{r.reply_preview}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
