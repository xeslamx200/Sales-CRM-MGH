import "server-only";
import { randomBytes } from "node:crypto";
import { cache } from "react";
import { createClient } from "@/server/supabase/server";
import { createAdminClient } from "@/server/supabase/admin";
import { AppError, check } from "@/server/action";
import { getViewer, type Viewer } from "@/server/auth/viewer";
import { MEDIA_BUCKET, storageKeyName } from "@/server/whatsapp/media";
import { normalizeWebsite, SOFTWARE_MAX_UPLOAD, SOFTWARE_UPLOAD_TYPES } from "@/lib/software.ts";
import type { Json } from "@/types/database";

/** Where this person may open the software section, and where they are on the software team (admins always are): one database function decides both. */
const myCompanies = cache(async (): Promise<{ company_id: string; is_team: boolean }[]> => {
  const { data } = await (await createClient()).rpc("my_software_companies");
  return data ?? [];
});
export const softwareCompanyIds = cache(async (viewer: Viewer): Promise<string[]> => {
  const real = new Set(viewer.companies.filter((c) => !c.isSandbox).map((c) => c.id));
  return (await myCompanies()).filter((r) => real.has(r.company_id)).map((r) => r.company_id);
});
/** The companies where this person is on the software team: they alone upload, see and download the project files. */
export const softwareTeamCompanyIds = cache(async (viewer: Viewer): Promise<string[]> => {
  const real = new Set(viewer.companies.filter((c) => !c.isSandbox).map((c) => c.id));
  return (await myCompanies()).filter((r) => r.is_team && real.has(r.company_id)).map((r) => r.company_id);
});

/** The contacts linked to projects that this person may see (RLS decides); a linked id missing from the map is hidden from them. */
export async function projectContacts(ids: (string | null)[]): Promise<Map<string, { id: string; name: string; phone: string | null }>> {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  if (want.length === 0) return new Map();
  const { data } = await (await createClient()).from("contacts").select("id, full_name, phone_e164").in("id", want);
  return new Map((data ?? []).map((c) => [c.id, { id: c.id, name: c.full_name, phone: c.phone_e164 }]));
}

/** Display names for the people in a project's log (someone may have left the company since, so this does not go through memberships). */
export async function profileNames(ids: (string | null)[]): Promise<Map<string, string>> {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  if (want.length === 0) return new Map();
  const { data } = await createAdminClient().from("profiles").select("id, full_name").in("id", want);
  return new Map((data ?? []).map((r) => [r.id, r.full_name]));
}

async function removeFiles(paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  const { error } = await createAdminClient().storage.from(MEDIA_BUCKET).remove(paths);
  if (error) console.error("[software] could not remove files", { count: paths.length });   // an orphan file costs a little space, nothing else
}

export type SoftwareProjectInput = {
  id: string | null; companyId: string; clientName: string; website: string; staffCount: number | null; whatsappNumbers: number; instagramAccounts: number;
  messengerPages: number; otherChannels: string; requirements: string; status: string; ownerId: string | null; contactId?: string | null;
};

export async function saveSoftwareProjectServer(d: SoftwareProjectInput): Promise<string> {
  const site = normalizeWebsite(d.website);
  if (d.website.trim() !== "" && site === null) throw new AppError("software.invalid");
  const data: Json = {
    client_name: d.clientName, website: site ?? "", staff_count: d.staffCount, whatsapp_numbers: d.whatsappNumbers, instagram_accounts: d.instagramAccounts,
    messenger_pages: d.messengerPages, other_channels: d.otherChannels, requirements: d.requirements, status: d.status, owner_id: d.ownerId,
    ...(d.contactId !== undefined ? { contact_id: d.contactId ?? "" } : {}),
  };
  const res = await (await createClient()).rpc("save_software_project", { p_id: d.id as string, p_company_id: d.companyId, p_data: data });
  return check(res) as string;
}

export async function deleteSoftwareProjectServer(id: string): Promise<void> {
  const res = await (await createClient()).rpc("delete_software_project", { p_id: id });
  const paths = check(res);
  await removeFiles(Array.isArray(paths) ? paths.filter((p): p is string => typeof p === "string") : []);
}

/** Step 1 of uploading a file to a project: a one-time signed URL under the project's own folder (the user must be able to see the project). */
export async function prepareSoftwareUpload(input: { projectId: string; filename: string; mimeType: string; size: number }) {
  const supabase = await createClient();
  const { data: p } = await supabase.from("software_projects").select("id, company_id").eq("id", input.projectId).maybeSingle();
  if (!p || !(await softwareTeamCompanyIds(await getViewer())).includes(p.company_id)) throw new AppError("auth.forbidden");
  if (!SOFTWARE_UPLOAD_TYPES[input.mimeType]) throw new AppError("media.unsupported_type");
  if (input.size <= 0 || input.size > SOFTWARE_MAX_UPLOAD) throw new AppError("media.too_large");
  const path = `software/${p.company_id}/${p.id}/${randomBytes(9).toString("hex")}/${storageKeyName(input.filename)}`;
  const { data, error } = await createAdminClient().storage.from(MEDIA_BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw new AppError("generic");
  return { path: data.path, token: data.token };
}

export async function addSoftwareFileServer(d: { projectId: string; deliverableId: string | null; kind: string; title: string; path: string | null; url: string | null; mimeType: string | null }): Promise<string> {
  const supabase = await createClient();
  let size: number | null = null;
  if (d.path) {
    // the file must really be in Storage with a permitted type and size (the database checks the folder)
    const { data, error } = await createAdminClient().storage.from(MEDIA_BUCKET).info(d.path);
    if (error || !data) throw new AppError("media.not_uploaded");
    const type = (data.contentType ?? d.mimeType ?? "").split(";")[0] ?? "";
    size = data.size ?? 0;
    if (!SOFTWARE_UPLOAD_TYPES[type]) { await removeFiles([d.path]); throw new AppError("media.unsupported_type"); }
    if (size <= 0 || size > SOFTWARE_MAX_UPLOAD) { await removeFiles([d.path]); throw new AppError("media.too_large"); }
  }
  const res = await supabase.rpc("add_software_file", {
    p_project_id: d.projectId, p_deliverable_id: d.deliverableId as string, p_kind: d.kind, p_title: d.title, p_storage_path: d.path as string, p_url: d.url as string,
    p_mime_type: d.mimeType as string, p_size: size as number,
  });
  if (res.error) {
    if (d.path) await removeFiles([d.path]);
    throw res.error;
  }
  return res.data as string;
}

export async function deleteSoftwareFileServer(id: string): Promise<void> {
  const res = await (await createClient()).rpc("delete_software_file", { p_id: id });
  const path = check(res);
  if (typeof path === "string") await removeFiles([path]);
}

/** Where a file or link of a project lives, after the user's own session has read the row (RLS): a link, or a 60-second signed URL. */
export async function softwareFileTarget(id: string): Promise<string> {
  const { data } = await (await createClient()).from("software_files").select("storage_path, url").eq("id", id).maybeSingle();
  if (!data) throw new AppError("media.unavailable");
  if (data.url) return data.url;
  const signed = await createAdminClient().storage.from(MEDIA_BUCKET).createSignedUrl(data.storage_path ?? "", 60);
  if (signed.error || !signed.data) throw new AppError("media.unavailable");
  return signed.data.signedUrl;
}


/** The people of a set of companies (names only), for the "sales owner" picker and the access list. Only called after the caller's own software access was checked. */
export async function companyPeople(companyIds: string[]): Promise<{ id: string; name: string; companyId: string }[]> {
  if (companyIds.length === 0) return [];
  const { data } = await createAdminClient().from("company_memberships")
    .select("company_id, user_id, profile:profiles!company_memberships_user_id_fkey(full_name, is_active)")
    .in("company_id", companyIds).eq("is_active", true);
  return (data ?? []).filter((r) => r.profile?.is_active).map((r) => ({ id: r.user_id, name: r.profile?.full_name ?? "", companyId: r.company_id }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** For the owner's panel: the company's teams, the chosen one, and who is in it (leader and members). */
export async function softwareTeamInfo(companyIds: string[]): Promise<{ teams: { id: string; companyId: string; name: string }[]; chosen: Record<string, string | null>; members: Record<string, string[]> }> {
  if (companyIds.length === 0) return { teams: [], chosen: {}, members: {} };
  const admin = createAdminClient();
  const [teams, settings] = await Promise.all([
    admin.from("teams").select("id, company_id, name, manager_id").in("company_id", companyIds).eq("is_active", true).order("name"),
    admin.from("software_settings").select("company_id, team_id").in("company_id", companyIds),
  ]);
  const chosen: Record<string, string | null> = Object.fromEntries((settings.data ?? []).map((s) => [s.company_id, s.team_id]));
  const pick = (teams.data ?? []).filter((t) => Object.values(chosen).includes(t.id));
  const mem = pick.length ? (await admin.from("team_memberships").select("team_id, user_id").in("team_id", pick.map((t) => t.id))).data ?? [] : [];
  const members: Record<string, string[]> = {};
  for (const t of pick) members[t.company_id] = [...new Set([...(t.manager_id ? [t.manager_id] : []), ...mem.filter((m) => m.team_id === t.id).map((m) => m.user_id)])];
  return { teams: (teams.data ?? []).map((t) => ({ id: t.id, companyId: t.company_id, name: t.name })), chosen, members };
}
