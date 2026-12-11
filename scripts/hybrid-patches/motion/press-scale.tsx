// [paseo-ios15] motion feedback: press-scale wrapper.
// The animated node is a dedicated Animated.View with a *static* RN StyleSheet.
// It never shares a node with a Unistyles dynamic style (Fabric crash on iOS 15).
import { useCallback, type ComponentProps, type ReactNode } from "react";
import { StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { lightHaptic } from "./haptics";

const PRESS_SPRING = {
  damping: 18,
  stiffness: 300,
  mass: 0.6,
  overshootClamping: true,
};

/** Drive a press scale from the existing Pressable's onPressIn/onPressOut. */
export function usePressScale(pressedScale = 0.96, haptic = true, disabled = false) {
  const scale = useSharedValue(1);
  const onPressIn = useCallback(() => {
    if (disabled) return;
    scale.value = withSpring(pressedScale, PRESS_SPRING);
    if (haptic) lightHaptic();
  }, [disabled, haptic, pressedScale, scale]);
  const onPressOut = useCallback(() => {
    scale.value = withSpring(1, PRESS_SPRING);
  }, [scale]);
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));
  return { animatedStyle, onPressIn, onPressOut };
}

const staticStyles = StyleSheet.create({ root: {} });

/** Standalone animated layer; caller-owned layout styles are passed in via `style` on the outside. */
export function PressScaleView({
  style,
  children,
}: {
  style?: ComponentProps<typeof Animated.View>["style"];
  children?: ReactNode;
}) {
  return <Animated.View style={[staticStyles.root, style]}>{children}</Animated.View>;
}

const LAYOUT_KEYS = new Set([
  "flex",
  "flexGrow",
  "flexShrink",
  "flexBasis",
  "width",
  "height",
  "minWidth",
  "maxWidth",
  "minHeight",
  "maxHeight",
  "alignSelf",
  "margin",
  "marginHorizontal",
  "marginVertical",
  "marginTop",
  "marginBottom",
  "marginLeft",
  "marginRight",
  "marginStart",
  "marginEnd",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.getPrototypeOf(value) === Object.prototype;
}

/**
 * Split a caller's style into layout keys (outer animated wrapper) and the rest (inner themed
 * control). Registered / Unistyles style objects are kept whole on the inner node.
 */
export function splitLayoutStyle(style: StyleProp<ViewStyle>): {
  layout: StyleProp<ViewStyle>[];
  rest: StyleProp<ViewStyle>[];
} {
  const layout: StyleProp<ViewStyle>[] = [];
  const rest: StyleProp<ViewStyle>[] = [];
  const entries = Array.isArray(style) ? style : [style];
  for (const entry of entries) {
    if (isPlainObject(entry)) {
      const outer: Record<string, unknown> = {};
      const inner: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(entry)) {
        if (LAYOUT_KEYS.has(key)) outer[key] = value;
        else inner[key] = value;
      }
      if (Object.keys(outer).length > 0) layout.push(outer as ViewStyle);
      if (Object.keys(inner).length > 0) rest.push(inner as ViewStyle);
    } else if (entry != null && entry !== false) {
      rest.push(entry as ViewStyle);
    }
  }
  return { layout, rest };
}
