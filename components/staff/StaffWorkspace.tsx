"use client";

import { ThaiDateInput } from "@/components/ui/ThaiDateInput";
import { decimalText } from "@/lib/decimal-text";
import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Home, Plus, Sparkles } from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import { expenseCategoryLabel, EXPENSE_CATEGORY_KEYS, incomeCategoryLabel, INCOME_CATEGORY_KEYS } from "@/lib/expense-categories";
import { formatDateTh } from "@/lib/date";
import { formatMoneyShort } from "@/lib/money";

type Draft = { kind: "income" | "expense"; amount: string; paymentMethod: string; category: string; note: string; entryDate: string };
type Branch = { id: string; name: string; shop_name: string };
type Entry = { id: string; kind: string; amount: string; note: string | null; entry_date: string; branch: string };

const field = "mt-1 w-full rounded-lg bg-rz-elevated px-3 py-2.5";
const button = "min-h-11 rounded-lg bg-rz-btn px-4 text-rz-bg disabled:opacity-50";
const tabs = [{ id: "home", label: "หน้าหลัก", icon: Home }, { id: "entry", label: "จดรายการ", icon: Plus }, { id: "rizq", label: "Rizq", icon: Sparkles }] as const;

export function StaffWorkspace({ email, branches, entries, initialDate }: { email: string; branches: Branch[]; entries: Entry[]; initialDate: string }) {
  const router = useRouter();
  const [tab, setTab] = useState<(typeof tabs)[number]["id"]>("home");
  const [choice, setChoice] = useState("");
  const [code, setCode] = useState("");
  const [text, setText] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft>({ kind: "expense", amount: "", category: "expense_misc", paymentMethod: "", note: "", entryDate: initialDate });
  const branchId = branches.length === 1 ? branches[0].id : branches.some(branch => branch.id === choice) ? choice : "";
  const hasAccess = branches.length > 0;

  useEffect(() => {
    if (hasAccess) void apiFetch("/api/staff", { method: "POST", body: JSON.stringify({ action: "enter" }) });
  }, [hasAccess]);

  async function submit(event: FormEvent<HTMLFormElement>, action: "accept" | "record" | "rizq") {
    event.preventDefault();
    setMessage("");
    setBusy(true);
    try {
      if (action === "rizq") {
        const rs = await apiFetch<{ message?: string; draft?: { kind: Draft["kind"]; amount: number; paymentMethod: string | null; category: string | null; note: string | null; entryDate: string | null } }>("/api/staff/rizq", {
          method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ text, branchId }),
        });
        if (!rs.ok) { setMessage(rs.message); return; }
        const proposed = rs.data.draft;
        if (!proposed) { setMessage(rs.data.message ?? "ลองพิมพ์รายการใหม่อีกครั้ง"); return; }
        setDraft({ ...proposed, amount: String(proposed.amount), paymentMethod: proposed.paymentMethod ?? "",
          category: proposed.category ?? (proposed.kind === "income" ? "other_income" : "expense_misc"),
          note: proposed.note ?? "", entryDate: proposed.entryDate ?? initialDate });
        setTab("entry");
        setMessage("ตรวจรายการที่ Rizq เตรียมไว้ก่อนกดบันทึก");
        return;
      }
      const rs = await apiFetch("/api/staff", { method: "POST", body: JSON.stringify(action === "accept" ? { action, code } : {
        action, branchId, kind: draft.kind, entry: { ...draft, amount: Number(draft.amount) },
      }) });
      if (!rs.ok) { setMessage(rs.message); return; }
      setTab("home");
      setCode("");
      setText("");
      setDraft(prev => ({ ...prev, amount: "", note: "" }));
      setMessage(action === "accept" ? "รับสิทธิ์แล้ว" : "บันทึกรายการแล้ว");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const branch = branches.find(item => item.id === branchId);
  const branchField = branches.length === 1 ? <p>บันทึกเข้า {branch?.shop_name} · {branch?.name}</p> : <label className="block">บันทึกเข้า
    <select className={field} value={branchId} onChange={event => setChoice(event.target.value)} required>
      <option value="">เลือกสาขา</option>
      {branches.map(item => <option key={item.id} value={item.id}>{item.shop_name} · {item.name}</option>)}
    </select>
  </label>;

  return <div className="mx-auto min-h-dvh w-full max-w-md bg-rz-bg px-4 pb-28 pt-5">
    <header className="mb-5 flex items-center justify-between gap-4">
      <div><h1 className="text-xl font-bold">พื้นที่พนักงาน</h1><p className="break-all text-sm text-rz-muted">{email}</p></div>
      <button className="min-h-11 shrink-0 underline" type="button" onClick={async () => {
        const result = await apiFetch("/api/auth/logout", { method: "POST" });
        if (result.ok) window.location.assign("/login?next=/staff");
        else setMessage(result.message);
      }}>ออกจากระบบ</button>
    </header>
    {message && <p role="status" className="mb-3 rounded-lg bg-rz-elevated p-3">{message}</p>}
    {!branches.length ? <form className="space-y-3" onSubmit={event => void submit(event, "accept")}>
      <label className="block">รหัสเชิญจากเจ้าของร้าน<input className={field} value={code} onChange={event => setCode(event.target.value)} required autoComplete="off" /></label>
      <button className={button} disabled={busy}>รับสิทธิ์</button>
    </form> : <>
      {tab === "home" && <section className="space-y-3">
        <p className="text-sm text-rz-muted">{branches.map(item => `${item.shop_name} · ${item.name}`).join(", ")}</p>
        <h2 className="font-semibold">รายการที่ฉันบันทึกล่าสุด</h2>
        {!entries.length && <p className="text-rz-muted">ยังไม่มีรายการ กด ＋ เพื่อเริ่มจด</p>}
        {entries.map(entry => <div key={entry.id} className="rounded-xl bg-rz-elevated p-3">
          <p>{entry.note || (entry.kind === "income" ? "รายรับ" : "รายจ่าย")} · {formatMoneyShort(entry.amount)}</p>
          <p className="text-sm text-rz-muted">{entry.branch} · {formatDateTh(entry.entry_date)}</p>
        </div>)}
      </section>}
      {tab === "entry" && <form className="space-y-3" onSubmit={event => void submit(event, "record")}>
        {branchField}
        <label className="block">ประเภท<select className={field} value={draft.kind} onChange={event => setDraft({ ...draft, kind: event.target.value === "income" ? "income" : "expense", category: event.target.value === "income" ? "other_income" : "expense_misc" })}>
          <option value="expense">รายจ่าย</option><option value="income">รายรับ</option>
        </select></label>
        <label className="block">จำนวนเงิน<input className={field} type="text" inputMode="decimal" value={draft.amount} onChange={event => setDraft({ ...draft, amount: decimalText(event.target.value) })} required /></label>
        <label className="block">หมวด<select className={field} value={draft.category} onChange={event => setDraft({ ...draft, category: event.target.value })}>
          {(draft.kind === "income" ? INCOME_CATEGORY_KEYS : EXPENSE_CATEGORY_KEYS).map(category => <option key={category} value={category}>{(draft.kind === "income" ? incomeCategoryLabel : expenseCategoryLabel)(category)}</option>)}
        </select></label>
        <label className="block">ช่องทางชำระเงิน<select className={field} value={draft.paymentMethod} onChange={event => setDraft({ ...draft, paymentMethod: event.target.value })} required>
          <option value="">เลือกช่องทาง</option><option value="cash">เงินสด</option><option value="transfer">เงินโอน</option>
        </select></label>
        <label className="block">วันที่<ThaiDateInput className={field} value={draft.entryDate} onChange={event => setDraft({ ...draft, entryDate: event.target.value })} required /></label>
        <label className="block">หมายเหตุ<input className={field} maxLength={255} value={draft.note} onChange={event => setDraft({ ...draft, note: event.target.value })} /></label>
        <button className={button} disabled={busy || !branchId}>บันทึกรายการ</button>
      </form>}
      {tab === "rizq" && <form className="space-y-3" onSubmit={event => void submit(event, "rizq")}>
        {branchField}
        <label className="block">ให้ Rizq ช่วยเตรียมรายการ<textarea className={field} maxLength={500} value={text} onChange={event => setText(event.target.value)} placeholder="ซื้อวัตถุดิบ 350 บาท เงินโอน" required /></label>
        <button className={button} disabled={busy || !branchId}>ให้ Rizq เตรียมรายการ</button>
      </form>}
      <nav aria-label="เมนูพนักงาน" className="fixed inset-x-0 bottom-0 mx-auto grid w-full max-w-md grid-cols-3 border-t border-rz-elevated bg-rz-bg pb-[env(safe-area-inset-bottom)]">
        {tabs.map(({ id, label, icon: Icon }) => <button type="button" key={id} aria-current={tab === id ? "page" : undefined} disabled={busy} className={`flex min-h-16 flex-col items-center justify-center gap-1 ${tab === id ? "text-rz-btn" : "text-rz-muted"}`} onClick={() => { setTab(id); setMessage(""); }}>
          <Icon size={id === "entry" ? 26 : 22} />{label}
        </button>)}
      </nav>
    </>}
  </div>;
}
