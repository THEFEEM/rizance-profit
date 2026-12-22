import Link from "next/link";
import { redirect } from "next/navigation";
import { listAuditEntries } from "@/lib/audit-log-queries";
import { getCurrentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/** A10 (T13 · demo-1226) — บันทึกย้อนหลัง: ใครทำอะไรเมื่อไร (เจ้าของเท่านั้น · แอปบัญชี) */
export default async function ShopActivityPage({
  searchParams,
}: {
  searchParams: Promise<{ all?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const all = (await searchParams).all === "1";
  const entries = await listAuditEntries(user.id, { all });

  return (
    <div className="pb-6">
      <div className="px-4 pt-3">
        <h1 className="text-lg font-medium text-rz-text">บันทึกย้อนหลัง</h1>
        <p className="mt-1 text-sm text-rz-muted">ยกเลิกบิล ส่วนลดเกินเกณฑ์ ปิดเงินสด ลบ/แก้รายการ — 200 รายการล่าสุด</p>
        <div className="mt-3 flex gap-2 text-xs">
          <Link
            href="/shop/activity"
            className={`tap-target inline-flex items-center rounded-full px-3 ${!all ? "bg-rz-green/15 text-rz-green" : "border-[0.5px] border-rz-border text-rz-muted"}`}
          >
            เรื่องสำคัญ
          </Link>
          <Link
            href="/shop/activity?all=1"
            className={`tap-target inline-flex items-center rounded-full px-3 ${all ? "bg-rz-green/15 text-rz-green" : "border-[0.5px] border-rz-border text-rz-muted"}`}
          >
            ทั้งหมด
          </Link>
        </div>
      </div>

      {entries.length === 0 ? (
        <p className="px-4 pt-6 text-sm text-rz-hint">ยังไม่มีบันทึก</p>
      ) : (
        <ul className="mx-4 mt-3 divide-y divide-rz-border rounded-[14px] border-[0.5px] border-rz-border bg-rz-card">
          {entries.map((e) => (
            <li key={e.id} className="px-4 py-3">
              <div className="flex items-baseline justify-between gap-3">
                <span className={`text-sm font-medium ${e.action === "pos_bill_voided" || e.action === "pos_discount_over_limit" || e.action.endsWith("_failed") ? "text-rz-red" : "text-rz-text"}`}>
                  {e.label}
                </span>
                <time className="shrink-0 text-[11px] text-rz-hint" dateTime={e.at}>
                  {new Date(e.at).toLocaleString("th-TH", { timeZone: "Asia/Bangkok", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                </time>
              </div>
              {e.summary && <p className="rz-tabular mt-0.5 break-words text-xs text-rz-muted">{e.summary}</p>}
              <p className="mt-0.5 text-[11px] text-rz-hint">โดย {e.who}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
