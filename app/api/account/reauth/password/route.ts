import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserFromRequest } from "@/lib/session";
import { findUserByEmail } from "@/lib/queries";
import { verifyPassword } from "@/lib/auth";
import { issueReauthProof } from "@/lib/oauth-state";
import { authRateLimitExceeded, clientIp } from "@/lib/rate-limit";
import { isSameOriginRequest } from "@/lib/account-deletion-flow";

/**
 * A-3.4 — ยืนยันตัวตนสดด้วยรหัสผ่าน (คู่กับ /api/auth/google/reauth)
 *
 * ผลลัพธ์คือ proof **ตัวเดียวกัน** กับฝั่ง Google (`issueReauthProof` · cookie rizance_reauth
 * HttpOnly · Secure บน Vercel · path /api/account · 10 นาที · ผูก uid) → endpoint ลบบัญชี
 * ตรวจด้วย verifyReauthProof ตัวเดียว ไม่ว่าจะยืนยันด้วยวิธีไหน
 *
 * · ต้องล็อกอิน + ยืนยันกับ DB (getCurrentUser) · userId มาจาก session เท่านั้น
 * · เฉพาะบัญชีที่มีรหัสผ่าน (email / both) — บัญชี Google ล้วนใช้ Google reauth
 * · ตอบรหัสผิด/ไม่มีรหัสแบบเดียวกัน (ไม่บอกใบ้ภายใน) · rate limit ต่อผู้ใช้และต่อ IP
 * ⚠️ rate limiter เป็น in-memory ต่อ instance (lib/rate-limit.ts) — เหมือน login เดิม
 */
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ error: { message: "Forbidden", code: "bad_origin" } }, { status: 403, headers: NO_STORE });
  }

  const user = await getCurrentUserFromRequest(req);
  if (!user) {
    return NextResponse.json({ error: { message: "Unauthorized" } }, { status: 401, headers: NO_STORE });
  }

  for (const key of [`reauth:user:${user.id}`, `reauth:ip:${clientIp(req)}`]) {
    const retryAfter = authRateLimitExceeded(key);
    if (retryAfter !== null) {
      return NextResponse.json(
        { error: { message: "Too many attempts. Please wait and try again.", code: "rate_limited" } },
        { status: 429, headers: { ...NO_STORE, "Retry-After": String(retryAfter) } },
      );
    }
  }

  if (user.authProvider === "google") {
    return NextResponse.json(
      { error: { message: "บัญชีนี้ใช้ Google ยืนยันตัวตน", code: "password_not_set" } },
      { status: 409, headers: NO_STORE },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: { message: "Invalid JSON body" } }, { status: 400, headers: NO_STORE });
  }
  const password = (body as { password?: unknown } | null)?.password;
  if (typeof password !== "string" || password.length === 0 || password.length > 200) {
    return NextResponse.json({ error: { message: "Invalid input" } }, { status: 400, headers: NO_STORE });
  }

  const record = await findUserByEmail(user.email);
  const hash = record && record.id === user.id ? record.passwordHash : null;
  const ok = hash ? await verifyPassword(password, hash) : false;
  if (!ok) {
    // ข้อความเดียวกันทุกกรณีที่ไม่ผ่าน
    return NextResponse.json(
      { error: { message: "รหัสผ่านไม่ถูกต้อง", code: "reauth_failed" } },
      { status: 401, headers: NO_STORE },
    );
  }

  const proof = await issueReauthProof(user.id);
  const res = NextResponse.json({ data: { reauthenticated: true } }, { headers: NO_STORE });
  res.cookies.set(proof.name, proof.value, proof.options);
  return res;
}
