import { Store } from "lucide-react";
import { UserAvatar } from "@/components/UserAvatar";
import { shopInitial } from "@/lib/user-display";

export function TodayHeader({
  displayName,
  avatarUrl,
  dateLabel,
  mode,
  posUrl,
}: {
  displayName: string;
  avatarUrl?: string | null;
  dateLabel: string;
  mode: "regular" | "booth" | "project" | "personal";
  /** F3 (T5) — ปุ่มไปหน้าจอขาย POS · ใส่เฉพาะโหมดร้าน */
  posUrl?: string;
}) {
  const ringColor =
    mode === "personal"
      ? "ring-rz-rose"
      : mode === "booth"
        ? "ring-rz-amber"
        : mode === "project"
          ? "ring-rz-purple"
          : "ring-rz-green";

  return (
    <header className="flex shrink-0 items-center justify-between gap-3 px-4 py-3">
      <div className="flex min-w-0 items-center gap-3">
        <UserAvatar
          key={avatarUrl ?? "initials"}
          name={displayName}
          avatarUrl={avatarUrl}
          size="sm"
          ringClassName={ringColor}
          initials={mode === "personal" ? undefined : shopInitial(displayName)}
        />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-rz-text">{displayName}</p>
          <p className="text-[11px] text-rz-hint">{dateLabel}</p>
        </div>
      </div>
      {posUrl ? (
        <a
          href={posUrl}
          className="tap-target flex h-9 shrink-0 items-center gap-1.5 rounded-full border-[0.5px] border-rz-border bg-rz-card px-3 text-xs font-medium text-rz-text active:bg-rz-elevated"
          aria-label="ไปหน้าจอขาย POS"
        >
          <Store className="h-4 w-4 text-rz-green" strokeWidth={2} aria-hidden />
          POS
        </a>
      ) : null}
    </header>
  );
}
