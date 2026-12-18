import { logManager } from "@/lib/manager-pin-queries";
import { pushStaff } from "@/lib/pos-push-queries";
import { createNote } from "@/lib/store-note-queries";

/**
 * A1 (demo-1226) — แจ้งเจ้าของร้านทุกครั้งที่ยกเลิกบิล POS
 *
 * ช่องทาง 3 ชั้น (ใช้ของที่มีอยู่แล้ว ไม่มี migration):
 *   1) hr_audit_logs (logManager)  — audit log ถาวร
 *   2) สมุดร้าน (store_notes)       — เห็นเฉพาะเจ้าของ/ผู้จัดการ (visibility owner_manager)
 *   3) web push เฉพาะเครื่องที่เปิด "แจ้งเตือนผู้จัดการ" (0112) — ไม่เด้งที่เครื่องหน้าเคาน์เตอร์
 *      ยังไม่มีเครื่องไหนเปิด → ข้าม push (มี log) · audit + สมุดร้านยังบันทึกเสมอ
 *
 * เรียกหลัง COMMIT แล้วเท่านั้น — การแจ้งล้มต้องไม่ทำให้การยกเลิกพัง
 * แต่ห้ามเงียบ: log error พร้อมช่องทางที่ล้มเสมอ
 */

const METHOD_TH: Record<string, string> = {
  cash: "เงินสด",
  promptpay: "PromptPay",
  thai_chuay_thai: "ไทยช่วยไทย",
  split: "แบ่งจ่าย",
};

export async function notifyBillVoided(
  userId: string,
  info: { billId: string; billNo: string; total: string; paymentMethod: string; reason: string },
): Promise<void> {
  const method = METHOD_TH[info.paymentMethod] ?? info.paymentMethod;
  const title = `ยกเลิกบิล ${info.billNo} · ฿${info.total}`;
  const body = `ช่องทาง: ${method}\nเหตุผล: ${info.reason}\nยืนยันด้วย PIN ผู้จัดการ`;

  const channels = ["audit_log", "store_note", "push"] as const;
  const results = await Promise.allSettled([
    logManager(userId, "pos_bill_voided", {
      billId: info.billId,
      billNo: info.billNo,
      total: info.total,
      paymentMethod: info.paymentMethod,
      reason: info.reason,
    }),
    createNote(userId, {
      title,
      body,
      type: "problem",
      priority: info.paymentMethod === "cash" ? "urgent" : "important",
      visibility: "owner_manager",
      source: "manager",
    }),
    pushStaff(userId, {
      title: `🧾 ${title}`,
      body: `${method} · ${info.reason}`,
      tag: `pos-bill-void-${info.billId}`,
    }, { managerOnly: true, path: "/history" }),
  ]);

  results.forEach((r, i) => {
    if (r.status === "rejected") {
      console.error(`[pos-void-notify] ${channels[i]} failed`, { billId: info.billId, err: r.reason });
    }
  });
}
