// [paseo-ios15] motion feedback: haptics behind the project's touch guard.
// No-ops on web / desktop so the patch never changes non-phone behaviour.
import * as Haptics from "expo-haptics";
import { supportsTouchHaptics } from "@/constants/touch-timing";

export function lightHaptic(): void {
  if (!supportsTouchHaptics) return;
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
}

export function selectionHaptic(): void {
  if (!supportsTouchHaptics) return;
  void Haptics.selectionAsync().catch(() => {});
}

export function successHaptic(): void {
  if (!supportsTouchHaptics) return;
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
}
