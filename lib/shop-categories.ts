export type ShopCategory = {
  id: string;
  kind: "income" | "expense";
  name: string;
  icon: string;
  pinned: boolean;
  archived: boolean;
  uses: number;
};

export const shopIcons = [
  "tag", "truck", "package", "bike", "wrench", "settings", "store",
  "utensils", "megaphone", "shopping-bag", "briefcase", "wallet",
] as const;

export function suggestedShopIcons(name: string) {
  const preferred = /ขนส่ง|ส่งของ|เดินทาง/.test(name) ? ["truck", "package", "bike"]
    : /ซ่อม|อะไหล่/.test(name) ? ["wrench", "settings", "package"]
      : /แพ็ก|บรรจุ/.test(name) ? ["package", "shopping-bag", "tag"]
        : /อาหาร|วัตถุดิบ/.test(name) ? ["utensils", "store", "package"]
          : /โฆษณา|การตลาด/.test(name) ? ["megaphone", "tag", "briefcase"]
            : ["tag", "store", "wallet"];
  return [...new Set([...preferred, ...shopIcons])];
}
