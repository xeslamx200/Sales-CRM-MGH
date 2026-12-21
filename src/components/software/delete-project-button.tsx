"use client";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/app/dialogs";
import { useI18n } from "@/components/i18n-provider";
import { deleteSoftwareProject } from "@/actions/software";

export function DeleteProjectButton({ id, name }: { id: string; name: string }) {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <ConfirmDialog
      trigger={<Button variant="outline"><Trash2 />{t.software.deleteProject}</Button>}
      title={t.software.deleteTitle}
      description={`«${name}» — ${t.software.deleteBody}`}
      confirmLabel={t.software.deleteProject}
      destructive
      successMessage={t.software.deleted}
      onConfirm={async () => { const r = await deleteSoftwareProject({ id }); if (r.ok) router.push("/software"); return r; }}
    />
  );
}
