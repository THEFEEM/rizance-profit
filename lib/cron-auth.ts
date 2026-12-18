import { timingSafeEqual } from "node:crypto";

/**
 * ตรวจ header ของ Vercel Cron: `Authorization: Bearer ${CRON_SECRET}`
 * secret สั้นกว่า 16 ตัว / ไม่มี / header ไม่มี → ไม่ผ่าน · เทียบแบบ constant-time
 */
export function isAuthorizedCron(authHeader: string | null, secret: string | undefined): boolean {
  if (!secret || secret.length < 16 || !authHeader) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const got = Buffer.from(authHeader);
  return got.length === expected.length && timingSafeEqual(got, expected);
}
