"use client";

import { useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { LogOut, Pencil } from "lucide-react";
import { ProfileModeSection } from "@/components/profile/ProfileModeSection";
import { SubscriptionProfileSection } from "@/components/profile/SubscriptionProfileSection";
import { ClearDataModal } from "@/components/settings/ClearDataModal";
import { BoothMemberEditor } from "@/components/booth/BoothMemberEditor";
import { ShopMemberEditor } from "@/components/shop/ShopMemberEditor";
import { ShopProfileSection } from "@/components/profile/ShopProfileSection";
import type { ShopProfile } from "@/lib/shop-profile-queries";
import { UserAvatar } from "@/components/UserAvatar";
import { shopInitial } from "@/lib/user-display";
import { apiFetch } from "@/lib/api-client";
import { CONTACT_CHANNELS } from "@/lib/contact-channels";
import { SHOW_PARTNERS_SECTION } from "@/lib/feature-flags";
import { getAppVersionLabel } from "@/lib/app-version";
import type { AuthProvider } from "@/types";
import type { ShopMember } from "@/types/shop";
import type { BoothMember } from "@/types/booth";
import type { User } from "@/types";

function authProviderBadge(provider: AuthProvider): string | null {
  if (provider === "google") return "เข้าสู่ระบบด้วย Google";
  if (provider === "both") return "อีเมล + Google";
  return null;
}

export function ProfilePageContent({
  user,
  mode,
  boothId,
  boothName,
  projectId,
  shopMembers = [],
  boothMembers = [],
  boothClosed = false,
  shopProfile = null,
}: {
  user: User;
  mode: "regular" | "booth" | "project" | "personal";
  boothId?: string;
  boothName?: string;
  projectId?: string;
  shopMembers?: ShopMember[];
  boothMembers?: BoothMember[];
  boothClosed?: boolean;
  /** E2 (T12) — มี = โหมดร้าน: แก้ชื่อร้านในส่วน "ข้อมูลร้าน" แทนหัวโปรไฟล์ */
  shopProfile?: ShopProfile | null;
}) {
  const router = useRouter();
  const [name, setName] = useState(user.shopName);
  const profileLabel = user.displayName || name;
  const providerBadge = authProviderBadge(user.authProvider);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(user.shopName);
  const [saving, setSaving] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [showClearModal, setShowClearModal] = useState(false);

  async function saveName() {
    const trimmed = draft.trim();
    if (!trimmed) {
      setNameError("กรุณาระบุชื่อ");
      return;
    }
    if (trimmed === name) {
      setEditing(false);
      return;
    }

    setSaving(true);
    setNameError(null);
    const res = await apiFetch<{ user: User }>("/api/user", {
      method: "PATCH",
      body: JSON.stringify({ shopName: trimmed }),
    });
    setSaving(false);

    if (res.ok) {
      setName(res.data.user.shopName);
      setDraft(res.data.user.shopName);
      setEditing(false);
      router.refresh();
    } else {
      setNameError(res.fields?.shopName?.[0] ?? res.message);
    }
  }

  function cancelEdit() {
    setDraft(name);
    setNameError(null);
    setEditing(false);
  }

  async function logout() {
    setLogoutBusy(true);
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  }

  return (
    <div className="px-4 pb-8 pt-4" data-context="profile">
      <div className="flex flex-col items-center text-center">
        {/* B7 (T14) — โหมดร้าน = โลโก้ร้าน (ไม่มี → ตัวอักษรแรกของชื่อร้าน) · รูปคนอยู่ในส่วน "บัญชีผู้ใช้" */}
        {shopProfile ? (
          <UserAvatar
            key={shopProfile.logoUrl ?? "initials"}
            name={shopProfile.shopName}
            avatarUrl={shopProfile.logoUrl}
            initials={shopInitial(shopProfile.shopName)}
            size="lg"
          />
        ) : (
          <UserAvatar name={profileLabel} avatarUrl={user.avatarUrl} size="lg" />
        )}

        <div className="mt-4 w-full max-w-xs">
          {editing ? (
            <div className="space-y-2">
              <label className="sr-only" htmlFor="profile-name">
                ชื่อ
              </label>
              <input
                id="profile-name"
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                maxLength={120}
                disabled={saving}
                className="w-full rounded-[12px] border-[0.5px] border-rz-border bg-rz-elevated px-3 py-2.5 text-center text-base font-medium text-rz-text outline-none focus:border-rz-green"
                autoFocus
              />
              {nameError && (
                <p className="text-sm text-rz-red" role="alert">
                  {nameError}
                </p>
              )}
              <div className="flex justify-center gap-2">
                <button
                  type="button"
                  onClick={cancelEdit}
                  disabled={saving}
                  className="tap-target rounded-full px-4 py-2 text-sm text-rz-hint"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  onClick={saveName}
                  disabled={saving}
                  className="tap-target rounded-full bg-rz-green px-4 py-2 text-sm font-medium text-rz-bg disabled:opacity-50"
                >
                  {saving ? "กำลังบันทึก…" : "บันทึก"}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-center gap-2">
              <h1 className="text-lg font-medium text-rz-text">{shopProfile?.shopName ?? name}</h1>
              {!shopProfile && <button
                type="button"
                onClick={() => {
                  setDraft(name);
                  setEditing(true);
                }}
                className="tap-target flex h-8 w-8 items-center justify-center rounded-full text-rz-muted active:bg-rz-elevated active:text-rz-hint"
                aria-label="แก้ไขชื่อ"
              >
                <Pencil className="h-4 w-4" strokeWidth={2} aria-hidden />
              </button>}
            </div>
          )}
        </div>

        <p className="mt-1 text-sm text-rz-muted">{user.email}</p>
        {providerBadge && (
          <span className="mt-2 inline-flex items-center rounded-full border-[0.5px] border-rz-border bg-rz-elevated px-3 py-1 text-xs text-rz-muted">
            {providerBadge}
          </span>
        )}
        {user.displayName && user.displayName !== name && (
          <p className="mt-1 text-xs text-rz-hint">{user.displayName}</p>
        )}
      </div>

      <div className="mt-8 space-y-4">
        {shopProfile && <ShopProfileSection initial={shopProfile} />}

        <section className="rounded-[14px] border-[0.5px] border-rz-border bg-rz-card">
          <h2 className="border-b-[0.5px] border-rz-border px-4 py-3 text-sm font-medium text-rz-text">
            บัญชีผู้ใช้
          </h2>
          <dl className="divide-y divide-rz-border text-sm">
            <div className="flex items-center justify-between gap-3 px-4 py-3">
              <dt className="text-rz-muted">{shopProfile ? "ชื่อผู้ใช้" : "ชื่อ"}</dt>
              <dd className="flex min-w-0 items-center gap-2 font-medium text-rz-text">
                {shopProfile ? <UserAvatar name={user.displayName || user.email} avatarUrl={user.avatarUrl} size="sm" /> : null}
                <span className="truncate">{shopProfile ? user.displayName || "—" : name}</span>
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 px-4 py-3">
              <dt className="text-rz-muted">อีเมล</dt>
              <dd className="truncate text-rz-text">{user.email}</dd>
            </div>
            {providerBadge && (
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <dt className="text-rz-muted">การเข้าสู่ระบบ</dt>
                <dd className="text-rz-text">{providerBadge}</dd>
              </div>
            )}
            {user.authProvider !== "google" && (
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <dt className="text-rz-muted">รหัสผ่าน</dt>
                <dd className="text-rz-hint">••••••••</dd>
              </div>
            )}
          </dl>
        </section>

        <SubscriptionProfileSection />

        <ProfileModeSection
          mode={mode}
          shopName={name}
          boothId={boothId}
          boothName={boothName}
          projectId={projectId}
        />

        {SHOW_PARTNERS_SECTION && mode === "regular" && (
          <ShopMemberEditor members={shopMembers} currency={user.currency} />
        )}

        {SHOW_PARTNERS_SECTION && mode === "booth" && boothId && (
          <section className="overflow-hidden rounded-[14px] border-[0.5px] border-rz-border bg-rz-card">
            <div className="border-b-[0.5px] border-rz-border px-4 py-3">
              <h2 className="text-sm font-medium text-rz-text">สมาชิกบูธ</h2>
              {boothName && (
                <p className="mt-0.5 text-xs text-rz-hint">{boothName}</p>
              )}
            </div>
            <div className="px-4 py-3">
              <BoothMemberEditor
                boothId={boothId}
                members={boothMembers}
                closed={boothClosed}
                currency={user.currency}
                allowAdd={false}
                hideHeader
              />
            </div>
          </section>
        )}

        <section className="rounded-[14px] border-[0.5px] border-rz-border bg-rz-card">
          <h2 className="border-b-[0.5px] border-rz-border px-4 py-3 text-sm font-medium text-rz-text">
            อื่นๆ
          </h2>
          <p className="flex items-center gap-3 border-b-[0.5px] border-rz-border px-4 py-3 text-sm text-rz-muted">
            <Image
              src="/icons/icon-192.png"
              alt=""
              width={22}
              height={22}
              className="h-[22px] w-[22px] shrink-0 rounded-full object-cover"
              unoptimized
            />
            <span>{getAppVersionLabel()}</span>
          </p>
        </section>

        <section className="rounded-[14px] border-[0.5px] border-rz-border bg-rz-card">
          <h2 className="border-b-[0.5px] border-rz-border px-4 py-3 text-sm font-medium text-rz-text">
            ติดต่อเรา
          </h2>
          <ul className="divide-y divide-rz-border">
            {CONTACT_CHANNELS.map((channel) => {
              const ChannelIcon = channel.icon;
              return (
              <li key={channel.id}>
                <a
                  href={channel.href}
                  target={channel.href.startsWith("http") ? "_blank" : undefined}
                  rel={channel.href.startsWith("http") ? "noopener noreferrer" : undefined}
                  className="flex items-center gap-3 px-4 py-3 text-sm active:bg-rz-elevated"
                >
                  <ChannelIcon
                    className="h-4 w-4 shrink-0 text-rz-muted"
                    strokeWidth={2}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-rz-muted">{channel.label}</span>
                    <span className="block truncate text-rz-text">{channel.value}</span>
                  </span>
                  <span className="text-rz-hint" aria-hidden>
                    ›
                  </span>
                </a>
              </li>
              );
            })}
          </ul>
        </section>

        <button
          type="button"
          onClick={logout}
          disabled={logoutBusy}
          className="tap-target flex min-h-12 w-full items-center justify-center gap-2 rounded-[14px] border-[0.5px] border-rz-border bg-rz-card text-sm font-medium text-rz-red active:bg-rz-elevated disabled:opacity-50"
        >
          {!logoutBusy && <LogOut className="h-4 w-4" strokeWidth={2} aria-hidden />}
          {logoutBusy ? "กำลังออก…" : "ออกจากระบบ"}
        </button>

        {/* E1 (T5) — ของที่ย้อนกลับไม่ได้อยู่ท้ายสุด แยกจากเมนูปกติ (เดิมอยู่ใต้ "อีเมล" กดพลาดง่าย) */}
        <section className="rounded-[14px] border-[0.5px] border-rz-red/40 bg-rz-card" aria-labelledby="danger-zone-title">
          <h2 id="danger-zone-title" className="border-b-[0.5px] border-rz-red/30 px-4 py-3 text-sm font-medium text-rz-red">
            โซนอันตราย
          </h2>
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <p className="text-xs text-rz-muted">
              ลบข้อมูลทั้งหมดของโหมดที่ใช้อยู่ ย้อนกลับไม่ได้ · ต้องพิมพ์ &quot;ยืนยัน&quot; ก่อน
            </p>
            <button
              type="button"
              onClick={() => setShowClearModal(true)}
              className="tap-target shrink-0 rounded-full border-[0.5px] border-rz-red/50 px-3 py-1.5 text-xs font-medium text-rz-red active:bg-rz-elevated"
            >
              รีเซ็ตข้อมูล
            </button>
          </div>
        </section>

        <ClearDataModal
          open={showClearModal}
          mode={mode}
          onClose={() => setShowClearModal(false)}
          onSuccess={() => setShowClearModal(false)}
        />
      </div>
    </div>
  );
}
