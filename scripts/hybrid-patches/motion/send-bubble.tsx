// [paseo-ios15] motion feedback: one-shot float-in for the message the user just sent.
// The pending set is bounded and consumed exactly once, so list recycling never re-animates.
import { useEffect, useState, type ReactNode } from "react";
import { StyleSheet } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

const MAX_PENDING_BUBBLES = 200;
const pending = new Set<string>();

export function queueSendBubble(clientMessageId: string | undefined): void {
  if (!clientMessageId) return;
  pending.add(clientMessageId);
  if (pending.size > MAX_PENDING_BUBBLES) {
    const oldest = pending.values().next().value;
    if (oldest !== undefined) pending.delete(oldest);
  }
}

const staticStyles = StyleSheet.create({ root: {} });

export function SendBubbleMotion({
  clientMessageId,
  children,
}: {
  clientMessageId: string | undefined;
  children: ReactNode;
}) {
  // Decide during the first render so the bubble never paints at full opacity before fading in.
  const [animate] = useState(() => Boolean(clientMessageId && pending.delete(clientMessageId)));
  const opacity = useSharedValue(animate ? 0 : 1);
  const translateY = useSharedValue(animate ? 10 : 0);

  useEffect(() => {
    if (!animate) return;
    const easing = Easing.out(Easing.cubic);
    opacity.value = withTiming(1, { duration: 150, easing });
    translateY.value = withTiming(0, { duration: 150, easing });
  }, [animate, opacity, translateY]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateY: translateY.value }],
  }));

  return <Animated.View style={[staticStyles.root, animatedStyle]}>{children}</Animated.View>;
}
