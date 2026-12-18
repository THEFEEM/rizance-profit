"use client";

import { useEffect } from "react";
import { playTapSound } from "@/lib/sound";

const controls = 'button, a[href], [role="button"], [role="tab"], [role="switch"], input[type="submit"], input[type="button"]';

export default function TouchFeedback() {
  useEffect(() => {
    let pointerType = "";
    function rememberPointer(event: PointerEvent) {
      pointerType = event.pointerType;
    }
    function onClick(event: MouseEvent) {
      const source = (event as PointerEvent).pointerType || pointerType;
      if (!event.isTrusted || !event.detail || (source !== "touch" && source !== "pen")) return;
      const control = event.target instanceof Element && event.target.closest(controls);
      if (!control || control.closest(':disabled, [aria-disabled="true"], [inert]')) return;
      playTapSound();
      if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        navigator.vibrate?.(10);
      }
    }
    document.addEventListener("pointerdown", rememberPointer, true);
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("pointerdown", rememberPointer, true);
      document.removeEventListener("click", onClick, true);
    };
  }, []);
  return null;
}
