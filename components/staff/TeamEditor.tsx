"use client";

import { askConfirm } from "@/components/ui/AskSheet";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/api-client";

type Member = { id: string; email: string; branch_ids: string[]; accepted: boolean };

export function TeamEditor({ branches, members }: { branches: { id: string; name: string }[]; members: Member[] }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [branchIds, setBranchIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [code, setCode] = useState<string | null>(null);

  async function update(body: object) {
    setBusy(true);
    setCode(null);
    const result = await apiFetch<{ code?: string | null }>("/api/profit-team", { method: "POST", body: JSON.stringify(body) });
    setBusy(false);
    if (!result.ok) { setMessage(result.message); return; }
    setMessage("บันทึกสิทธิ์แล้ว");
    setCode(result.data.code ?? null);
    router.refresh();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void update({ action: "save", email, branchIds });
  }

  return <div className="space-y-4">
    <form onSubmit={submit} className="space-y-3 rounded-xl bg-rz-elevated p-4">
      <label className="block">อีเมลพนักงาน
        <input className="mt-1 w-full rounded-lg bg-rz-bg p-3" type="email" value={email} onChange={e => setEmail(e.target.value)} required />
      </label>
      <fieldset className="space-y-2">
        <legend>สาขาที่ให้บันทึก</legend>
        {branches.map(branch => <label key={branch.id} className="flex min-h-11 items-center gap-3">
          <input type="checkbox" checked={branchIds.includes(branch.id)} onChange={event => setBranchIds(ids => event.target.checked ? [...ids, branch.id] : ids.filter(id => id !== branch.id))} />
          {branch.name}
        </label>)}
        {!branches.length && <p className="text-rz-muted">ต้องมีสาขาที่เปิดใช้งานในทะเบียนสาขาก่อน</p>}
      </fieldset>
      <button type="submit" disabled={busy || branchIds.length === 0} className="min-h-11 rounded-lg bg-rz-btn px-4 text-rz-bg disabled:opacity-50">บันทึกสิทธิ์ / ออกรหัสเชิญ</button>
    </form>
    {message && <p role="status">{message}</p>}
    {code && <div className="space-y-2 rounded-xl bg-rz-elevated p-4">
      <p>ส่งรหัสนี้ให้พนักงานทางแชตส่วนตัว ให้เข้าสู่ระบบด้วยอีเมลที่เชิญ แล้วเปิด <a className="underline" href="/staff">หน้าพนักงาน</a> เพื่อกรอกรหัส รหัสใช้ได้ครั้งเดียวและมีอายุ 7 วัน</p>
      <input aria-label="รหัสเชิญ" className="w-full rounded-lg bg-rz-bg p-3" readOnly value={code} onFocus={e => e.target.select()} />
      <button className="min-h-11 underline" type="button" onClick={async () => {
        try {
          await navigator.clipboard.writeText(`เข้าสู่ระบบ Rizance ด้วยอีเมล ${email} ที่ ${window.location.origin}/staff แล้วกรอกรหัสเชิญ ${code}`);
          setMessage("คัดลอกข้อความเชิญแล้ว");
        } catch {
          setMessage("คัดลอกไม่สำเร็จ กรุณาเลือกรหัสเชิญแล้วคัดลอกเอง");
        }
      }}>คัดลอกข้อความเชิญ</button>
    </div>}
    {members.map(member => <div className="space-y-2 rounded-xl bg-rz-elevated p-4" key={member.id}>
      <p>{member.email}</p>
      <p className="text-sm text-rz-muted">{member.accepted ? "เปิดใช้งานแล้ว" : "รอตอบรับ"} · {branches.filter(branch => member.branch_ids.includes(branch.id)).map(branch => branch.name).join(", ") || "ไม่มีสาขาที่เปิดใช้งาน"}</p>
      <div className="flex gap-4">
        <button type="button" className="min-h-11 underline" onClick={() => { setEmail(member.email); setBranchIds(member.branch_ids.filter(id => branches.some(branch => branch.id === id))); setCode(null); }}>แก้สาขา / ออกรหัสใหม่</button>
        <button type="button" className="min-h-11 underline" disabled={busy} onClick={async () => {
          if (await askConfirm({ title: "ยกเลิกสิทธิ์ของคนนี้?", body: member.email, confirmLabel: "ยกเลิกสิทธิ์", cancelLabel: "ไม่ยกเลิก", danger: true })) void update({ action: "revoke", id: member.id });
        }}>ยกเลิกสิทธิ์</button>
      </div>
    </div>)}
  </div>;
}
