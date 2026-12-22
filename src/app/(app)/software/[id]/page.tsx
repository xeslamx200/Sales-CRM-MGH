import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader, Section, DetailList } from "@/components/app/page-header";
import { StatusBadge } from "@/components/app/status-badge";
import { ProjectDialog } from "@/components/software/project-dialog";
import { DeliverablesPanel, type DeliverableRow } from "@/components/software/deliverables-panel";
import { MeetingsPanel, type MeetingRow } from "@/components/software/meetings-panel";
import { FilesPanel, type FileRow } from "@/components/software/files-panel";
import { DeleteProjectButton } from "@/components/software/delete-project-button";
import { getViewer, isAdminOf } from "@/server/auth/viewer";
import { createClient } from "@/server/supabase/server";
import { companyPeople, softwareCompanyIds, softwareTeamCompanyIds } from "@/server/software";
import { asFileKind, asMeetingStatus, asStage, asStatus, progressOf } from "@/lib/software.ts";
import { fmt } from "@/i18n";
import { formatDate, formatNumber } from "@/lib/format.ts";

/** One project: client details, the stages delivered or not, and its proposal / documentation / spec files. */
export default async function SoftwareProjectPage({ params }: PageProps<"/software/[id]">) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const viewer = await getViewer();
  const { t, locale } = viewer;
  if ((await softwareCompanyIds(viewer)).length === 0) notFound();
  const supabase = await createClient();
  const { data: p } = await supabase.from("software_projects")
    .select("id, company_id, client_name, website, staff_count, whatsapp_numbers, instagram_accounts, messenger_pages, other_channels, requirements, status, owner_id, created_at")
    .eq("id", id).maybeSingle();
  if (!p) notFound();
  const isTeam = (await softwareTeamCompanyIds(viewer)).includes(p.company_id);
  const [del, files, people, mt] = await Promise.all([
    supabase.from("software_deliverables").select("id, stage, title, is_delivered, delivered_at, note, sort_order").eq("project_id", id).order("sort_order"),
    isTeam ? supabase.from("software_files").select("id, kind, deliverable_id, title, storage_path, url, mime_type, size").eq("project_id", id).order("created_at") : Promise.resolve({ data: [] as { id: string; kind: string; deliverable_id: string | null; title: string; url: string | null; mime_type: string | null; size: number | null }[] }),
    companyPeople([p.company_id]),
    supabase.from("software_meetings").select("id, starts_at, client_tz, title, note, status").eq("project_id", id).order("starts_at"),
  ]);
  const meetings: MeetingRow[] = (mt.data ?? []).map((m) => ({ id: m.id, startsAt: m.starts_at, clientTz: m.client_tz, title: m.title, note: m.note, status: asMeetingStatus(m.status) }));
  const company = viewer.companies.find((c) => c.id === p.company_id);
  const tz = company?.timezone ?? "UTC";
  const items: DeliverableRow[] = (del.data ?? []).map((d) => ({ id: d.id, stage: asStage(d.stage), title: d.title, isDelivered: d.is_delivered, deliveredAt: d.delivered_at, note: d.note }));
  const dateLabel = Object.fromEntries(items.filter((i) => i.deliveredAt).map((i) => [i.id, formatDate(i.deliveredAt, tz, locale)]));
  const stageOf = new Map(items.map((i) => [i.id, i.stage]));
  const stageItems: Record<string, string> = {};
  for (const i of items) if (i.title === null && !stageItems[i.stage]) stageItems[i.stage] = i.id;
  for (const i of items) if (!stageItems[i.stage]) stageItems[i.stage] = i.id;
  const fileRows: FileRow[] = (files.data ?? []).map((f) => ({ id: f.id, kind: asFileKind(f.kind), stage: stageOf.get(f.deliverable_id ?? "") ?? null, title: f.title, isLink: f.url !== null, url: f.url, mimeType: f.mime_type, size: f.size }));
  const total = progressOf(items.map((i) => ({ is_delivered: i.isDelivered })));
  const status = asStatus(p.status);
  const owner = people.find((x) => x.id === p.owner_id)?.name ?? null;
  const Back = locale === "ar" ? ArrowRight : ArrowLeft;

  return (
    <>
      <PageHeader
        title={<span dir="auto">{p.client_name}</span>}
        description={<StatusBadge tone="info">{t.software.statuses[status]}</StatusBadge>}
        actions={
          <>
            <Button asChild variant="outline"><Link href="/software" prefetch={false}><Back />{t.common.back}</Link></Button>
            <ProjectDialog
              companies={[{ value: p.company_id, label: company?.name ?? "" }]} people={people}
              project={{
                id: p.id, companyId: p.company_id, clientName: p.client_name, website: p.website ?? "", staffCount: p.staff_count, whatsappNumbers: p.whatsapp_numbers,
                instagramAccounts: p.instagram_accounts, messengerPages: p.messenger_pages, otherChannels: p.other_channels ?? "", requirements: p.requirements ?? "", status, ownerId: p.owner_id,
              }}
              trigger={<Button variant="outline"><Pencil />{t.software.editProject}</Button>}
            />
            {isAdminOf(viewer, p.company_id) && <DeleteProjectButton id={p.id} name={p.client_name} />}
          </>
        }
      />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <Section title={t.common.details}>
            <DetailList items={[
              { label: t.software.website, value: p.website ? <a href={p.website} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline" dir="ltr"><bdi>{p.website}</bdi></a> : null },
              { label: t.software.staffCount, value: p.staff_count == null ? null : formatNumber(p.staff_count, locale) },
              { label: t.software.whatsappNumbers, value: formatNumber(p.whatsapp_numbers, locale) },
              { label: t.software.instagramAccounts, value: formatNumber(p.instagram_accounts, locale) },
              { label: t.software.messengerPages, value: formatNumber(p.messenger_pages, locale) },
              { label: t.software.otherChannels, value: p.other_channels },
              { label: t.software.owner, value: owner },
              { label: t.common.createdAt, value: formatDate(p.created_at, tz, locale) },
            ]} />
            {p.requirements && (
              <div className="mt-4 border-t pt-3">
                <p className="text-sm text-muted-foreground">{t.software.requirements}</p>
                <p className="mt-1 whitespace-pre-wrap text-sm" dir="auto">{p.requirements}</p>
              </div>
            )}
          </Section>
          <Section title={t.software.meetings}><MeetingsPanel projectId={p.id} meetings={meetings} /></Section>
          {isTeam && <Section title={t.software.files}><FilesPanel projectId={p.id} files={fileRows} stageItems={stageItems} /></Section>}
        </div>
        <Section title={`${t.software.deliverables} — ${fmt(t.software.deliveredCount, { delivered: total.delivered, total: total.total })} (${formatNumber(total.percent, locale)}%)`}>
          <DeliverablesPanel projectId={p.id} items={items} dateLabel={dateLabel} readOnly={!isTeam} files={fileRows} />
        </Section>
      </div>
    </>
  );
}
