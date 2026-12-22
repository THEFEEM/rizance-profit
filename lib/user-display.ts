/** Display initials for avatar circles (1–2 chars from name). */
export function displayInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
  }
  return (name.trim().slice(0, 2) || "?").toUpperCase();
}

/** B7 (T14) — ตัวอักษรแรกของชื่อร้าน (ร้านที่ยังไม่มีโลโก้) · สระหน้า เ แ โ ใ ไ ต้องพ่วงพยัญชนะ เช่น "เอ" */
export function shopInitial(name: string): string {
  const s = name.trim();
  return (/^[เแโใไ]/.test(s) ? s.slice(0, 2) : s.slice(0, 1)).toUpperCase() || "?";
}

/** Preferred display label for a user (personal name vs shop name). */
export function getUserDisplayName(user: {
  displayName: string | null;
  shopName: string;
  email: string;
}): string {
  return user.displayName || user.shopName || user.email.split("@")[0];
}
