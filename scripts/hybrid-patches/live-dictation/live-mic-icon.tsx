// [paseo-ios15] motion feedback: recording disc pops in / retracts instead of hard-swapping.
import { useEffect } from "react";
import { StyleSheet as RNStyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  Keyframe,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { StyleSheet } from "react-native-unistyles";
import { TOOLBAR_DISC_SIZE } from "@/components/ui/control-geometry";

const BAR_FACTORS = [0.55, 0.85, 1, 0.7];
const MIN_HEIGHT = 5;
const MAX_HEIGHT = 15;

const popStyles = RNStyleSheet.create({
  root: {},
  bar: {
    width: 2.5,
    borderRadius: 999,
    backgroundColor: "#ffffff",
  },
});

const DISC_EXITING = new Keyframe({
  0: { opacity: 1, transform: [{ scale: 1 }] },
  100: { opacity: 0, transform: [{ scale: 0.6 }], easing: Easing.in(Easing.cubic) },
}).duration(180);

/** Recording-state mic: light-blue disc with four white bars that follow the voice volume. */
export function LiveMicIcon({ volume }: { volume: number }) {
  const animatedVolume = useSharedValue(0);
  const breath = useSharedValue(0.6);
  const discScale = useSharedValue(0.6);
  const discOpacity = useSharedValue(0);
  const barsFade = useSharedValue(0);

  useEffect(() => {
    animatedVolume.value = withTiming(Math.max(0, Math.min(1, volume)), {
      duration: 90,
      easing: Easing.out(Easing.cubic),
    });
  }, [animatedVolume, volume]);

  useEffect(() => {
    breath.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 900, easing: Easing.inOut(Easing.ease) }),
        withTiming(0.6, { duration: 900, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
      true,
    );
    return () => cancelAnimation(breath);
  }, [breath]);

  useEffect(() => {
    discScale.value = withSpring(1, {
      damping: 14,
      stiffness: 260,
      overshootClamping: true,
    });
    discOpacity.value = withTiming(1, { duration: 120, easing: Easing.out(Easing.cubic) });
    barsFade.value = withTiming(1, { duration: 150, easing: Easing.out(Easing.cubic) });
  }, [barsFade, discOpacity, discScale]);

  const discAnimated = useAnimatedStyle(() => ({
    opacity: discOpacity.value,
    transform: [{ scale: discScale.value }],
  }));

  const firstBar = useAnimatedStyle(() => ({
    height: MIN_HEIGHT + MAX_HEIGHT * Math.max(animatedVolume.value, 0.06 * breath.value) * BAR_FACTORS[0],
    opacity: barsFade.value,
  }));
  const secondBar = useAnimatedStyle(() => ({
    height: MIN_HEIGHT + MAX_HEIGHT * Math.max(animatedVolume.value, 0.06 * breath.value) * BAR_FACTORS[1],
    opacity: barsFade.value,
  }));
  const thirdBar = useAnimatedStyle(() => ({
    height: MIN_HEIGHT + MAX_HEIGHT * Math.max(animatedVolume.value, 0.06 * breath.value) * BAR_FACTORS[2],
    opacity: barsFade.value,
  }));
  const fourthBar = useAnimatedStyle(() => ({
    height: MIN_HEIGHT + MAX_HEIGHT * Math.max(animatedVolume.value, 0.06 * breath.value) * BAR_FACTORS[3],
    opacity: barsFade.value,
  }));

  return (
    <Animated.View style={[popStyles.root, discAnimated]} exiting={DISC_EXITING}>
      <View style={styles.disc} accessibilityLabel="实时听写中" testID="live-mic-recording">
        <Animated.View style={[popStyles.bar, firstBar]} />
        <Animated.View style={[popStyles.bar, secondBar]} />
        <Animated.View style={[popStyles.bar, thirdBar]} />
        <Animated.View style={[popStyles.bar, fourthBar]} />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create((theme) => ({
  disc: {
    width: TOOLBAR_DISC_SIZE,
    height: TOOLBAR_DISC_SIZE,
    borderRadius: theme.borderRadius.full,
    backgroundColor: "#38BDF8",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
}));
