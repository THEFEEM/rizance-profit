"use client";

import { useEffect, useState } from "react";
import { Eye, EyeOff } from "lucide-react";

/**
 * A8 (T9 · demo-1226) — ซ่อนยอดเงินในหน้าหลัก (ลูกค้า/พนักงานยืนข้าง ๆ ตอนเปิดแอป)
 * จำค่าไว้ในเครื่องนี้ (localStorage) · เบลอทุกตัวเลขที่มีคลาส rz-tabular / rz-money ภายใน scope
 * เป็นแค่การซ่อนบนจอ ไม่ใช่สิทธิ์ (เจ้าของเท่านั้นที่เข้าแอปบัญชีได้อยู่แล้ว)
 */
const KEY = "rz-hide-money";
const EVENT = "rz-hide-money-change";

function readHidden(): boolean {
  try {
    return window.localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

function useHiddenMoney(): [boolean, (next: boolean) => void] {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    setHidden(readHidden());
    const sync = () => setHidden(readHidden());
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  const set = (next: boolean) => {
    try {
      window.localStorage.setItem(KEY, next ? "1" : "0");
    } catch {
      /* โหมดส่วนตัวของเบราว์เซอร์บางตัวเขียนไม่ได้ — ยังสลับบนจอได้ */
    }
    setHidden(next);
    window.dispatchEvent(new Event(EVENT));
  };
  return [hidden, set];
}

export function MoneyPrivacyScope({ children }: { children: React.ReactNode }) {
  const [hidden] = useHiddenMoney();
  return <div data-hide-money={hidden ? "1" : "0"}>{children}</div>;
}

export function MoneyPrivacyToggle() {
  const [hidden, setHidden] = useHiddenMoney();
  return (
    <button
      type="button"
      onClick={() => setHidden(!hidden)}
      aria-pressed={hidden}
      aria-label={hidden ? "แสดงยอดเงิน" : "ซ่อนยอดเงิน"}
      title={hidden ? "แสดงยอดเงิน" : "ซ่อนยอดเงิน"}
      className="tap-target -mr-2 -mt-2 flex items-center justify-center rounded-full text-rz-hint active:bg-rz-elevated"
    >
      {hidden ? <EyeOff className="h-5 w-5" aria-hidden /> : <Eye className="h-5 w-5" aria-hidden />}
    </button>
  );
}
