// [paseo-ios15] motion feedback: the composer's trailing action no longer hard-switches.
// Dedicated Animated.View + static RN StyleSheet; no Unistyles style on this node.
import { useEffect, useRef, type ReactNode } from "react";
import { StyleSheet } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

const POP_SPRING = {
  damping: 20,
  stiffness: 320,
  mass: 0.6,
  overshootClamping: true,
};
const staticStyles = StyleSheet.create({ root: {} });

export function TrailingActionMotion({ kind, children }: { kind: string; children: ReactNode }) {
  // Keyed inner node: a new kind mounts fresh at opacity 0 (no one-frame flash of the new icon).
  const firstKind = useRef(kind);
  const changed = useRef(false);
  if (kind !== firstKind.current) changed.current = true;
  return (
    <TrailingActionInner key={kind} animate={changed.current}>
      {children}
    </TrailingActionInner>
  );
}

function TrailingActionInner({ animate, children }: { animate: boolean; children: ReactNode }) {
  const opacity = useSharedValue(animate ? 0 : 1);
  const scale = useSharedValue(animate ? 0.88 : 1);

  useEffect(() => {
    if (!animate) return;
    opacity.value = withTiming(1, { duration: 160, easing: Easing.out(Easing.cubic) });
    scale.value = withSpring(1, POP_SPRING);
  }, [animate, opacity, scale]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ scale: scale.value }],
  }));

  return <Animated.View style={[staticStyles.root, animatedStyle]}>{children}</Animated.View>;
}
