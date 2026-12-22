"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ImagePlus, Store } from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import type { ShopProfile } from "@/lib/shop-profile-queries";

/**
 * E2 (T12 · demo-1226) — ข้อมูลร้าน แยกจากบัญชีผู้ใช้
 * ชื่อร้าน · โลโก้ · ที่อยู่ · เบอร์ · เลขผู้เสียภาษี → ขึ้นบนใบเสร็จดิจิทัล POS
 */
const LOGO_ERRORS: Record<string, string> = {
  image_storage_not_configured: "ระบบเก็บรูปยังไม่พร้อม",
  file_too_large: "ไฟล์ใหญ่เกิน 5 MB",
  unsupported_type: "ใช้ได้เฉพาะ JPG, PNG, WebP",
};

export function ShopProfileSection({ initial }: { initial: ShopProfile }) {
  const router = useRouter();
  const [profile, setProfile] = useState(initial);
  const [shopName, setShopName] = useState(initial.shopName);
  const [address, setAddress] = useState(initial.address ?? "");
  const [phone, setPhone] = useState(initial.phone ?? "");
  const [taxId, setTaxId] = useState(initial.taxId ?? "");
  const [saving, setSaving] = useState(false);
  const [logoBusy, setLogoBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const dirty =
    shopName.trim() !== profile.shopName ||
    address.trim() !== (profile.address ?? "") ||
    phone.trim() !== (profile.phone ?? "") ||
    taxId.replace(/[\s-]/g, "") !== (profile.taxId ?? "");

  async function save() {
    setSaving(true);
    setMessage(null);
    const res = await apiFetch<{ profile: ShopProfile }>("/api/shop/profile", {
      method: "PATCH",
      body: JSON.stringify({ shopName, address, phone, taxId }),
    });
    setSaving(false);
    if (res.ok && res.data) {
      const p = res.data.profile;
      setProfile(p);
      setShopName(p.shopName);
      setAddress(p.address ?? "");
      setPhone(p.phone ?? "");
      setTaxId(p.taxId ?? "");
      setMessage({ kind: "ok", text: "บันทึกข้อมูลร้านแล้ว" });
      router.refresh();
    } else if (!res.ok) {
      setMessage({ kind: "error", text: res.message });
    }
  }

  async function uploadLogo(file: File) {
    setLogoBusy(true);
    setMessage(null);
    const form = new FormData();
    form.append("file", file);
    try {
      const response = await fetch("/api/shop/profile/logo", { method: "POST", body: form });
      const body = (await response.json().catch(() => null)) as
        | { data?: { logoUrl: string | null }; error?: string | { message?: string; code?: string } }
        | null;
      if (response.ok && body?.data) {
        setProfile((p) => ({ ...p, logoUrl: body.data!.logoUrl }));
        router.refresh();
      } else {
        const code = typeof body?.error === "string" ? body.error : body?.error?.code;
        const text = typeof body?.error === "object" ? body.error?.message : undefined;
        setMessage({ kind: "error", text: (code && LOGO_ERRORS[code]) || text || code || `อัปโหลดไม่สำเร็จ (${response.status})` });
      }
    } catch {
      setMessage({ kind: "error", text: "อัปโหลดไม่สำเร็จ ตรวจการเชื่อมต่อแล้วลองใหม่" });
    } finally {
      setLogoBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function removeLogo() {
    setLogoBusy(true);
    setMessage(null);
    const res = await apiFetch<{ logoUrl: null }>("/api/shop/profile/logo", { method: "DELETE" });
    setLogoBusy(false);
    if (res.ok) {
      setProfile((p) => ({ ...p, logoUrl: null }));
      router.refresh();
    } else {
      setMessage({ kind: "error", text: res.message });
    }
  }

  const inputClass =
    "mt-1 w-full rounded-[10px] border-[0.5px] border-rz-border bg-rz-elevated px-3 py-2.5 text-sm text-rz-text outline-none focus:border-rz-green";

  return (
    <section className="rounded-[14px] border-[0.5px] border-rz-border bg-rz-card" aria-labelledby="shop-profile-title">
      <div className="border-b-[0.5px] border-rz-border px-4 py-3">
        <h2 id="shop-profile-title" className="text-sm font-medium text-rz-text">ข้อมูลร้าน</h2>
        <p className="mt-0.5 text-xs text-rz-hint">แสดงบนใบเสร็จที่ส่งให้ลูกค้า</p>
      </div>
      {/* A10 (T13) — ทางเข้า "บันทึกย้อนหลัง" */}
      <Link href="/shop/activity" className="tap-target flex items-center justify-between border-b-[0.5px] border-rz-border px-4 text-sm text-rz-text">
        <span>บันทึกย้อนหลัง (ยกเลิกบิล · ส่วนลด · เงินขาด · ลบรายการ)</span>
        <span className="text-rz-hint" aria-hidden>›</span>
      </Link>
      <div className="space-y-3 px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-rz-elevated">
            {profile.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={profile.logoUrl} alt="โลโก้ร้าน" className="h-full w-full object-cover" />
            ) : (
              <Store className="h-6 w-6 text-rz-hint" aria-hidden />
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={logoBusy}
              onClick={() => fileRef.current?.click()}
              className="tap-target inline-flex items-center gap-1.5 rounded-full border-[0.5px] border-rz-border px-3 text-xs text-rz-text disabled:opacity-50"
            >
              <ImagePlus className="h-4 w-4" aria-hidden />
              {logoBusy ? "กำลังอัปโหลด…" : profile.logoUrl ? "เปลี่ยนโลโก้" : "ใส่โลโก้"}
            </button>
            {profile.logoUrl && (
              <button
                type="button"
                disabled={logoBusy}
                onClick={() => void removeLogo()}
                className="tap-target rounded-full px-3 text-xs text-rz-hint disabled:opacity-50"
              >
                ลบโลโก้
              </button>
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void uploadLogo(f);
            }}
          />
        </div>

        <label className="block">
          <span className="text-xs text-rz-muted">ชื่อร้าน</span>
          <input value={shopName} maxLength={120} onChange={(e) => setShopName(e.target.value)} disabled={saving} className={inputClass} />
        </label>
        <label className="block">
          <span className="text-xs text-rz-muted">ที่อยู่ร้าน</span>
          <textarea value={address} maxLength={300} rows={2} onChange={(e) => setAddress(e.target.value)} disabled={saving} className={inputClass} placeholder="ไม่บังคับ" />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="text-xs text-rz-muted">เบอร์โทร</span>
            <input value={phone} inputMode="tel" maxLength={30} onChange={(e) => setPhone(e.target.value)} disabled={saving} className={inputClass} placeholder="ไม่บังคับ" />
          </label>
          <label className="block">
            <span className="text-xs text-rz-muted">เลขผู้เสียภาษี</span>
            <input value={taxId} inputMode="numeric" maxLength={17} onChange={(e) => setTaxId(e.target.value)} disabled={saving} className={`${inputClass} rz-tabular`} placeholder="13 หลัก" />
          </label>
        </div>

        {message && (
          <p role={message.kind === "error" ? "alert" : "status"} className={`text-xs ${message.kind === "error" ? "text-rz-red" : "text-rz-green"}`}>
            {message.text}
          </p>
        )}
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving || !dirty || shopName.trim() === ""}
          className="tap-target w-full rounded-full bg-rz-green text-sm font-medium text-rz-bg disabled:opacity-40"
        >
          {saving ? "กำลังบันทึก…" : dirty ? "บันทึกข้อมูลร้าน" : "บันทึกแล้ว"}
        </button>
      </div>
    </section>
  );
}
