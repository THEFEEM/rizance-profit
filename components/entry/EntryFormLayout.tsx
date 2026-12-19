import { triggerHaptic } from "@/lib/haptics";

/** Scrollable fields above a sticky amount + numpad section. */
export function EntryFormLayout({
  children,
  pad,
  className = "",
  dataContext,
  haptics = false,
}: {
  children: React.ReactNode;
  pad: React.ReactNode;
  className?: string;
  dataContext?: string;
  haptics?: boolean;
}) {
  return (
    <div
      // F4 (T5) — เต็มความสูงของ <main> (layout เป็นที่เลื่อนหลัก) แทนการเดาความสูงเป็นตัวเลข
      className={`flex h-full flex-col overflow-hidden ${haptics ? "entry-haptics" : ""} ${className}`}
      onPointerDownCapture={haptics ? (event) => {
        const target = event.target;
        if (target instanceof Element && target.closest("button, [role='button'], [role='tab'], [role='radio']")) {
          triggerHaptic();
        }
      } : undefined}
      {...(dataContext ? { "data-context": dataContext } : {})}
    >
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      {pad}
    </div>
  );
}
