import { SignJWT, jwtVerify } from "jose";
import { sharedCookieBase } from "@/lib/manager-unlock";

/**
 * A9 (T13 · demo-1226) — คนขายประจำเครื่อง POS
 *
 * คุกกี้ httpOnly ที่เซิร์ฟเวอร์เซ็น (แบบเดียวกับโหมดผู้จัดการ 0087):
 *   sub = userId (ร้าน) · eid = employeeId · ver = เวอร์ชัน PIN ของพนักงานคนนั้น (epoch มิลลิวินาที)
 * เปลี่ยน/ลบ PIN → ver ไม่ตรง → คุกกี้ใบเก่าใช้ไม่ได้ทันที · ห้ามใส่ PIN/hash ลงคุกกี้
 * ไฟล์นี้ใช้แต่ jose (ไม่มี pg/bcrypt) เหมือน manager-unlock
 */

export const CASHIER_COOKIE = "rizance_cashier";
/** อยู่ได้ทั้งกะ — 12 ชม. แล้วต้องใส่ PIN ใหม่ */
export const CASHIER_SECONDS = 12 * 60 * 60;
const PURPOSE = "pos_cashier";

function secretKey(): Uint8Array {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 16) throw new Error("JWT_SECRET is missing or too short.");
  return new TextEncoder().encode(secret);
}

export async function signCashier(userId: string, employeeId: string, pinVersion: number): Promise<string> {
  return new SignJWT({ purpose: PURPOSE, eid: employeeId, ver: pinVersion })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${CASHIER_SECONDS}s`)
    .sign(secretKey());
}

export type CashierToken = { userId: string; employeeId: string; version: number };

export async function verifyCashierToken(token: string | undefined): Promise<CashierToken | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secretKey());
    if (payload.purpose !== PURPOSE) return null;
    if (typeof payload.sub !== "string" || typeof payload.eid !== "string" || typeof payload.ver !== "number") return null;
    return { userId: payload.sub, employeeId: payload.eid, version: payload.ver };
  } catch {
    return null;
  }
}

export function cashierCookieOptions(host: string) {
  return { ...sharedCookieBase(host), maxAge: CASHIER_SECONDS };
}

export function clearCashierCookieOptions(host: string) {
  return { ...sharedCookieBase(host), maxAge: 0 };
}
