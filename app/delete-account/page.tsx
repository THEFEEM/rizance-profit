import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, LegalSection } from "@/components/legal/LegalPage";
import { getUserId } from "@/lib/session";

/**
 * A-3.4 — หน้าเว็บสาธารณะสำหรับขอลบบัญชี (ข้อกำหนด Google Play: ขอลบได้โดยไม่ต้องติดตั้งแอป)
 *
 * · public (middleware PUBLIC_PATHS) · ไม่แสดง id ภายในใด ๆ
 * · ล็อกอินอยู่ → ปุ่มไป /profile/delete · ไม่ได้ล็อกอิน → /login?next=/profile/delete
 *   (next ผ่าน safeNextPath ทั้ง middleware / LoginForm / Google OAuth returnTo)
 * · ไม่ระบุระยะเวลาเก็บข้อมูลที่ยังไม่ได้ตัดสิน (A-3.3 policy pending) — ใช้ถ้อยคำทั่วไปที่ถูกต้อง
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "ลบบัญชี · Rizance",
  description: "วิธีขอลบบัญชี Rizance และข้อมูลที่เกี่ยวข้อง",
};

const SUPPORT_EMAIL = "lutfee7890@gmail.com";
const LAST_UPDATED = "26 กันยายน 2569";

export default async function DeleteAccountPublicPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const selfServiceEnabled = process.env.ACCOUNT_DELETION_ENABLED === "true";
  const justDeleted = selfServiceEnabled && params.deleted === "1";
  // JWT อย่างเดียว (ไม่แตะ DB) พอสำหรับเลือกปุ่ม — หน้าจริงตรวจ DB อีกชั้น
  const signedIn = selfServiceEnabled && !justDeleted && (await getUserId()) !== null;
  const startHref = signedIn ? "/profile/delete" : `/login?next=${encodeURIComponent("/profile/delete")}`;

  return (
    <LegalPage title="ลบบัญชี Rizance" updatedAt={LAST_UPDATED}>
      {justDeleted && (
        <div className="rounded-[14px] border-[0.5px] border-rz-green/40 bg-rz-green/10 p-4 text-sm text-rz-text">
          <p className="font-semibold text-rz-green">ลบบัญชีเรียบร้อยแล้ว</p>
          <p className="mt-1">
            บัญชีและข้อมูลของคุณถูกลบออกจากระบบแล้ว ไฟล์รูปที่เคยอัปโหลดจะถูกลบตามมาอัตโนมัติ
            หากต้องการใช้งานอีกครั้งสามารถสมัครใหม่ได้ (จะเป็นบัญชีใหม่ที่ไม่มีข้อมูลเดิม)
          </p>
        </div>
      )}

      <LegalSection title="วิธีขอลบบัญชี">
        {selfServiceEnabled && (
          <ol className="list-decimal space-y-2 pl-5">
            <li>เข้าสู่ระบบ Rizance (แอปหรือเว็บ www.rizance.com) ด้วยบัญชีที่ต้องการลบ</li>
            <li>ไปที่ <strong>โปรไฟล์ → ลบบัญชี</strong></li>
            <li>อ่านผลกระทบ แล้วยืนยันตัวตนอีกครั้งด้วย Google หรือรหัสผ่าน</li>
            <li>พิมพ์ <strong className="font-mono">DELETE</strong> แล้วกด “ลบบัญชีถาวร”</li>
          </ol>
        )}
        {selfServiceEnabled && !justDeleted && (
          <Link
            href={startHref}
            className="tap-target mt-4 inline-flex min-h-12 items-center justify-center rounded-[12px] bg-rz-red px-5 text-sm font-semibold text-white"
          >
            {signedIn ? "ไปหน้าลบบัญชี" : "เข้าสู่ระบบเพื่อลบบัญชี"}
          </Link>
        )}
        <p className="mt-4">
          {selfServiceEnabled ? "หากเข้าสู่ระบบไม่ได้ ส่งคำขอลบบัญชีจากอีเมลที่ใช้สมัครมาที่" : "ส่งคำขอลบบัญชีจากอีเมลที่ใช้สมัครมาที่"}{" "}
          <a href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("ขอลบบัญชี Rizance")}`} className="text-rz-green underline">
            {SUPPORT_EMAIL}
          </a>{" "}
          เราจะยืนยันความเป็นเจ้าของบัญชีก่อนดำเนินการ
        </p>
      </LegalSection>

      <LegalSection title="ข้อมูลที่ถูกลบ">
        <ul className="list-disc space-y-1 pl-5">
          <li>บัญชีผู้ใช้ อีเมล ชื่อร้าน รหัสผ่านที่เข้ารหัส และการเชื่อมต่อ Google</li>
          <li>ข้อมูลร้านค้าและบูธทั้งหมด — รายรับ รายจ่าย สรุป ต้นทุนและสูตร</li>
          <li>ประวัติแชทกับผู้ช่วย AI (Rizq) และรายการที่บันทึกจากใบเสร็จ ที่อยู่ในระบบของ Rizance</li>
          <li>ข้อมูล POS — เมนู ออเดอร์ บิล สมาชิก คูปอง ไรเดอร์ พนักงาน และรูปที่อัปโหลด (เมนู โลโก้ QR สลิป รูปในแชทออเดอร์)</li>
          <li>ข้อมูลจากโหมดเดิม (ส่วนตัว / องค์กร) หากบัญชีของคุณเคยใช้</li>
          <li>การสมัครสมาชิกแบบรายเดือนจะถูกยกเลิกทันทีก่อนลบบัญชี (ไม่มีการคืนเงินส่วนที่เหลืออัตโนมัติ)</li>
        </ul>
      </LegalSection>

      <LegalSection title="ข้อมูลที่อาจถูกเก็บต่อ">
        <ul className="list-disc space-y-1 pl-5">
          <li>
            บันทึกการลบบัญชีแบบย่อ (รหัสอ้างอิงภายใน สถานะ เวลา และจำนวนรายการที่ลบ — ไม่มีอีเมลหรือเนื้อหาข้อมูล)
            เพื่อยืนยันว่าการลบเสร็จสมบูรณ์และป้องกันการลบซ้ำ
          </li>
          <li>
            รายการชำระเงินที่เกิดขึ้นจริงในรูปแบบขั้นต่ำ (ประเภทแพ็กเกจ จำนวนเงิน สถานะ วันที่
            และรหัสรายการของผู้ให้บริการชำระเงิน) เพื่อการบัญชี การคืนเงิน/ข้อพิพาท การป้องกันการทุจริต
            หรือหน้าที่ตามกฎหมาย — เก็บแยกและ<strong>ไม่เชื่อมโยงกับบัญชีที่ถูกลบ</strong> (ไม่มีอีเมล ชื่อ หรือรหัสผู้ใช้)
          </li>
          <li>
            ข้อมูลที่ผู้ให้บริการชำระเงิน (Stripe · Omise) เก็บไว้ในระบบของตนเอง ตามข้อกำหนดของผู้ให้บริการและกฎหมายที่เกี่ยวข้อง
          </li>
          <li>
            ข้อความและรูปที่เคยส่งให้ <strong>OpenAI</strong> (ผู้ให้บริการ AI ภายนอกที่เราใช้ในปัจจุบัน)
            เพื่อประมวลผลแชทหรือรูปใบเสร็จ อยู่ภายใต้นโยบายการเก็บและลบข้อมูลของ OpenAI —
            ส่วนประวัติแชท AI ที่อยู่ในระบบของ Rizance จะถูกลบพร้อมบัญชี
          </li>
          <li>บันทึกระบบ (log) ทางเทคนิคที่หมดอายุและถูกลบไปตามรอบปกติ</li>
        </ul>
        <p className="mt-3 text-rz-muted">
          รายละเอียดเพิ่มเติมอยู่ใน{" "}
          <Link href="/privacy" className="text-rz-green underline">นโยบายความเป็นส่วนตัว</Link>
        </p>
      </LegalSection>
    </LegalPage>
  );
}
