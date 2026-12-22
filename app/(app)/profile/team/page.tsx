import { formatDateTh } from "@/lib/date";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { listBranches } from "@/lib/hr-employee-queries";
import { listStaffAccess, ownerBranchEntries, ownerBranchMonth, profitStaffEnabled } from "@/lib/profit-staff";
import { formatMoneyShort } from "@/lib/money";
import { TeamEditor } from "@/components/staff/TeamEditor";

export const dynamic = "force-dynamic";

export default async function TeamPage({ searchParams }: { searchParams: Promise<{ branch?: string }> }) {
  if (!profitStaffEnabled) notFound();
  const owner = await getCurrentUser();
  if (!owner) redirect("/login");
  const [branches, members, summary] = await Promise.all([listBranches(owner.id), listStaffAccess(owner.id), ownerBranchMonth(owner.id)]);
  const branchId = (await searchParams).branch;
  const selected = summary.find(branch => branch.id === branchId);
  const entries = selected ? await ownerBranchEntries(owner.id, selected.id) : [];
  return <section className="space-y-5 p-4 pb-28">
    <Link className="text-rz-muted" href="/profile">← ตั้งค่า</Link>
    <h1 className="text-xl font-bold">ทีมและสาขา</h1>
    <TeamEditor branches={branches.filter(branch => branch.isActive)} members={members} />
    {summary.length > 0 && <section className="space-y-2" aria-label="รายการแยกสาขาเดือนนี้">
      <h2 className="font-semibold">รายการที่ระบุสาขา · เดือนนี้</h2>
      {summary.map(branch => <div key={branch.id} className="rounded-xl bg-rz-elevated p-3">
        <Link href={{ pathname: "/profile/team", query: { branch: branch.id }, hash: "branch-entries" }} className="underline">{branch.name} · ดูรายการ</Link>
        <p className="text-sm text-rz-muted">รายรับ {formatMoneyShort(branch.income)} · รายจ่าย {formatMoneyShort(branch.expense)}</p>
      </div>)}
    </section>}
    {selected && <section id="branch-entries" className="space-y-2">
      <h2 className="font-semibold">{selected.name} · รายการล่าสุดในเดือนนี้ (สูงสุด 50)</h2>
      {entries.length === 0 && <p className="text-rz-muted">ยังไม่มีรายการ</p>}
      {entries.map(entry => <div key={`${entry.kind}-${entry.id}`} className="rounded-xl bg-rz-elevated p-3">
        <p>{entry.kind === "income" ? "รายรับ" : "รายจ่าย"} · {formatMoneyShort(entry.amount)}</p>
        <p className="text-sm text-rz-muted">{formatDateTh(entry.entry_date)}{entry.note ? ` · ${entry.note}` : ""}</p>
      </div>)}
    </section>}
  </section>;
}
