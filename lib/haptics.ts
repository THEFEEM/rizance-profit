/** Subtle tactile feedback where the browser and device support vibration. */
export function triggerHaptic() {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  try {
    navigator.vibrate(10);
  } catch {
    // Some browsers expose the API but block vibration for the current context.
  }
}
