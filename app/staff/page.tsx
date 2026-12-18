import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { listStaffBranches, listStaffEntries, profitStaffEnabled } from "@/lib/profit-staff";
import { today } from "@/lib/date";
import { StaffWorkspace } from "@/components/staff/StaffWorkspace";

export const dynamic = "force-dynamic";

export default async function StaffPage() {
  if (!profitStaffEnabled) notFound();
  const actor = await getCurrentUser();
  if (!actor) redirect("/login?next=/staff");
  const [branches, entries] = await Promise.all([listStaffBranches(actor.id), listStaffEntries(actor.id)]);
  return <StaffWorkspace email={actor.email} branches={branches} entries={entries} initialDate={today()} />;
}
