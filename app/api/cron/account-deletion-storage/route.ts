import { NextRequest, NextResponse } from "next/server";
import { listRequestsNeedingStorageCleanup, runStorageCleanup } from "@/lib/account-deletion-queries";
import { isAuthorizedCron } from "@/lib/cron-auth";

/**
 * A-3.4 — cron: ลบไฟล์ใน Storage ที่ค้างจากการลบบัญชี
 *
 * · Vercel Cron เรียกด้วย GET + `Authorization: Bearer ${CRON_SECRET}` (กลไกมาตรฐานของ Vercel)
 * · ไม่มี CRON_SECRET = ปิดตัวเอง (503) · secret ผิด = 401
 * · ไม่รับ user id / request id จากภายนอกเลย — เลือกเองจาก status='db_deleted' เท่านั้น
 *   (แถว users ถูกลบไปแล้วใน tx เดียวกับการตั้ง status นั้น ⇒ ไม่มีทางแตะผู้ใช้ที่ยังใช้งานอยู่)
 * · runStorageCleanup ลองเฉพาะรายการที่ค้าง · 404 = สำเร็จ · เรียกซ้ำได้
 * · batch มีขอบเขต (≤ 10 คำขอต่อรอบ)
 */
export const dynamic = "force-dynamic";

const BATCH = 10;

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: { code: "cron_not_configured" } }, { status: 503 });
  }
  if (!isAuthorizedCron(req.headers.get("authorization"), secret)) {
    return NextResponse.json({ error: { code: "unauthorized" } }, { status: 401 });
  }

  const ids = await listRequestsNeedingStorageCleanup(BATCH);
  let completed = 0;
  let attempted = 0;
  for (const id of ids) {
    try {
      const r = await runStorageCleanup(id);
      if (r) {
        attempted++;
        if (r.completed) completed++;
      }
    } catch {
      // คำขอนี้ลองรอบหน้า · ไม่ log รายละเอียดไฟล์
    }
  }
  return NextResponse.json(
    { data: { requests: ids.length, attempted, completed } },
    { headers: { "Cache-Control": "no-store" } },
  );
}
