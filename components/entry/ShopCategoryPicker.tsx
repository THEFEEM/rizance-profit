"use client";

import { useRef, useState, type ReactNode } from "react";
import { Plus, X, Bike, Briefcase, Megaphone, Package, Settings, ShoppingBag, Store, Tag, Truck, Utensils, Wallet, Wrench } from "lucide-react";
import { CategoryGrid } from "@/components/CategoryGrid";
import { apiFetch } from "@/lib/api-client";
import { suggestedShopIcons, type ShopCategory } from "@/lib/shop-categories";

const icons = {
  tag: [Tag, "ป้าย"], truck: [Truck, "รถขนส่ง"], package: [Package, "กล่อง"],
  bike: [Bike, "มอเตอร์ไซค์"], wrench: [Wrench, "ประแจ"], settings: [Settings, "เฟือง"],
  store: [Store, "ร้านค้า"], utensils: [Utensils, "อาหาร"], megaphone: [Megaphone, "ประกาศ"],
  "shopping-bag": [ShoppingBag, "ถุงสินค้า"], briefcase: [Briefcase, "กระเป๋างาน"], wallet: [Wallet, "กระเป๋าเงิน"],
} as const;

export function shopCategoryIcon(key: string) {
  const [Icon] = icons[key as keyof typeof icons] ?? icons.tag;
  return <Icon size={19} aria-hidden />;
}

type Option = { value: string; label: string; icon: ReactNode };

export function ShopCategoryPicker({
  kind, defaults, categories, defaultUses, value, onSelect, onChange, onOpen, disabled,
}: {
  kind: ShopCategory["kind"];
  defaults: readonly Option[];
  categories: ShopCategory[];
  defaultUses: Record<string, number>;
  value: string;
  onSelect: (value: string) => void;
  onChange: (category: ShopCategory) => void;
  onOpen: () => void;
  disabled: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [view, setView] = useState<"list" | "manage" | "editor">("list");
  const [search, setSearch] = useState("");
  const [showArchive, setShowArchive] = useState(false);
  const [editing, setEditing] = useState<ShopCategory>();
  const [name, setName] = useState("");
  const [icon, setIcon] = useState<string>();
  const [pinned, setPinned] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const relevant = categories.filter(c => c.kind === kind);
  const active = relevant.filter(c => !c.archived).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.uses - a.uses);
  const toOption = (c: ShopCategory) => ({ value: c.id, label: c.name, icon: shopCategoryIcon(c.icon) });
  const quick = [
    ...active.map(c => ({ option: toOption(c), pinned: c.pinned, uses: c.uses })),
    ...defaults.filter(o => !["expense_misc", "other_income"].includes(o.value))
      .map(option => ({ option, pinned: false, uses: defaultUses[option.value] ?? 0 })),
  ].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.uses - a.uses)
    .slice(0, 5).map(({ option }) => option);
  const selected = [...active.map(toOption), ...defaults].find(o => o.value === value);
  if (selected && !quick.some(o => o.value === value)) {
    quick.splice(4, 1, selected);
  }
  const suggested = suggestedShopIcons(name);
  const selectedIcon = icon ?? suggested[0];
  const matches = (label: string) => label.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase());
  const control = "tap-target rounded-lg border border-rz-border px-3 py-2 text-sm";

  function openEditor(category?: ShopCategory, initialName = search.trim()) {
    setEditing(category);
    setName(category?.name ?? initialName);
    setIcon(category?.icon);
    setPinned(category?.pinned ?? false);
    setError("");
    setView("editor");
    if (!dialog.current?.open) dialog.current?.showModal();
  }

  async function save(archived = editing?.archived ?? false) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await apiFetch<Omit<ShopCategory, "uses">>("/api/shop/categories", {
        method: editing ? "PATCH" : "POST",
        body: JSON.stringify({ id: editing?.id, kind, name, icon: selectedIcon, pinned, archived }),
      });
      if (!res.ok) { setError(res.message); return; }
      const category = { ...res.data, uses: editing?.uses ?? 0 };
      onChange(category);
      if (!editing) onSelect(category.id);
      if (archived && value === category.id) onSelect(defaults[0].value);
      dialog.current?.close();
    } catch {
      setError("บันทึกหมวดไม่สำเร็จ ลองอีกครั้ง");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <p className="text-xs text-rz-muted">{kind === "income" ? "หมวดรายรับ" : "หมวดรายจ่าย"}</p>
        <button type="button" aria-haspopup="dialog" disabled={disabled}
          className="tap-target flex items-center gap-1 rounded-lg border border-rz-green/40 bg-rz-green/10 px-3 text-xs font-medium text-rz-green"
          onClick={() => { onOpen(); openEditor(undefined, ""); }}>
          <Plus size={14} aria-hidden /> เพิ่มหมวด
        </button>
      </div>
      <fieldset disabled={disabled}>
        <CategoryGrid options={quick} value={value} onChange={onSelect} columns={3}
          trailing={
            <button type="button" aria-haspopup="dialog"
              className="tap-target flex min-h-12 flex-col items-center justify-center gap-1 rounded-[11px] border border-dashed border-rz-border bg-rz-card text-xs text-rz-green"
              onClick={() => {
                onOpen();
                setSearch(""); setShowArchive(false); setView("list"); setError("");
                if (!dialog.current?.open) dialog.current?.showModal();
              }}>
              <span aria-hidden className="text-lg leading-none">•••</span>ดูหมวดทั้งหมด
            </button>
          } />
      </fieldset>
      <dialog ref={dialog} aria-label="หมวดของร้าน" className="m-auto mb-0 max-h-[85dvh] w-full max-w-md overflow-y-auto rounded-t-[18px] border-[0.5px] border-rz-border bg-rz-card p-5 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] text-rz-text shadow-xl backdrop:bg-black/60 sm:mb-auto sm:rounded-[18px] sm:pb-5"
        onCancel={event => { if (busy) event.preventDefault(); }}>
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-lg font-medium">{view === "list" ? "เลือกหมวด" : view === "manage" ? "จัดการหมวด" : editing ? "แก้ไขหมวด" : kind === "income" ? "เพิ่มหมวดรายรับ" : "เพิ่มหมวดรายจ่าย"}</h2>
          <button type="button" aria-label="ปิด" className="tap-target grid min-h-11 min-w-11 place-items-center rounded-lg text-rz-muted" disabled={busy} onClick={() => dialog.current?.close()}><X size={20} aria-hidden /></button>
        </div>
        {view !== "editor" ? (
          <>
            <input aria-label="ค้นหาชื่อหมวด" placeholder="ค้นหาชื่อหมวด" value={search} onChange={e => setSearch(e.target.value)} className={`${control} w-full bg-rz-bg`} />
            <div className="my-2 flex flex-wrap gap-2">
              {view === "list" ? <>
                <button type="button" className={`${control} text-rz-green`} onClick={() => openEditor()}>{search.trim() && !active.some(c => matches(c.name)) && !defaults.some(o => matches(o.label)) ? `＋ สร้างหมวด “${search.trim().slice(0, 50)}”` : "＋ เพิ่มหมวด"}</button>
                <button type="button" className={control} onClick={() => { setSearch(""); setView("manage"); }}>จัดการหมวด</button>
              </> : <>
                <button type="button" className={control} onClick={() => { setShowArchive(false); setView("list"); }}>กลับไปเลือกหมวด</button>
                <button type="button" className={control} onClick={() => setShowArchive(!showArchive)}>{showArchive ? "ดูหมวดที่ใช้งาน" : "ดูหมวดในคลัง"}</button>
              </>}
            </div>
            {view === "list" ? (
              <CategoryGrid
                options={[
                  ...active.filter(c => matches(c.name)).map(c => ({ ...toOption(c), badge: c.pinned ? "ปักหมุด" : undefined })),
                  ...defaults.filter(o => matches(o.label)),
                ]}
                value={value}
                onChange={v => { onSelect(v); dialog.current?.close(); }}
              />
            ) : (showArchive ? relevant.filter(c => c.archived) : active).filter(c => matches(c.name)).map(c => (
              <div key={c.id} className="flex items-center gap-2 border-b border-rz-border py-2">
                <span className="flex flex-1 items-center gap-2">{shopCategoryIcon(c.icon)} {c.name}{c.pinned && <small> · ปักหมุด</small>}</span>
                <button type="button" className={control} onClick={() => openEditor(c)}>แก้ไข</button>
              </div>
            ))}
          </>
        ) : (
          <form onSubmit={e => { e.preventDefault(); void save(); }} className="space-y-3">
            <label className="block">ชื่อหมวด<input value={name} onChange={e => setName(e.target.value)} maxLength={50} required disabled={busy} className={`${control} mt-1 w-full bg-rz-bg`} /></label>
            <p className="text-sm text-rz-muted">ไอคอนที่แนะนำอยู่ด้านบน</p>
            <fieldset disabled={busy}>
              <CategoryGrid options={suggested.map(key => ({ value: key, label: icons[key as keyof typeof icons][1], icon: shopCategoryIcon(key) }))} value={selectedIcon} onChange={setIcon} columns={4} />
            </fieldset>
            <label className="flex items-center gap-2"><input type="checkbox" checked={pinned} onChange={e => setPinned(e.target.checked)} disabled={busy} />ปักหมุด</label>
            {error && <p role="alert" className="text-sm text-rz-red">{error}</p>}
            <button type="submit" disabled={busy || !name.trim()} className={`${control} w-full bg-rz-green font-semibold text-rz-bg`}>{editing ? "บันทึกการแก้ไข" : "สร้างและใช้หมวดนี้"}</button>
            {editing && <button type="button" disabled={busy} className={`${control} w-full`} onClick={() => void save(!editing.archived)}>{editing.archived ? "นำกลับมาใช้" : "เก็บเข้าคลัง"}</button>}
          </form>
        )}
      </dialog>
    </div>
  );
}
