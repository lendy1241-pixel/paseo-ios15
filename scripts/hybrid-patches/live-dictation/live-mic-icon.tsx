import { useEffect } from "react";
import { View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { StyleSheet } from "react-native-unistyles";
import { TOOLBAR_DISC_SIZE } from "@/components/ui/control-geometry";

const BAR_FACTORS = [0.55, 0.85, 1, 0.7];
const MIN_HEIGHT = 5;
const MAX_HEIGHT = 15;

/** Recording-state mic: light-blue disc with four white bars that follow the voice volume. */
export function LiveMicIcon({ volume }: { volume: number }) {
  const animatedVolume = useSharedValue(0);
  const breath = useSharedValue(0.6);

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

  const firstBar = useAnimatedStyle(() => ({
    height: MIN_HEIGHT + MAX_HEIGHT * Math.max(animatedVolume.value, 0.06 * breath.value) * BAR_FACTORS[0],
  }));
  const secondBar = useAnimatedStyle(() => ({
    height: MIN_HEIGHT + MAX_HEIGHT * Math.max(animatedVolume.value, 0.06 * breath.value) * BAR_FACTORS[1],
  }));
  const thirdBar = useAnimatedStyle(() => ({
    height: MIN_HEIGHT + MAX_HEIGHT * Math.max(animatedVolume.value, 0.06 * breath.value) * BAR_FACTORS[2],
  }));
  const fourthBar = useAnimatedStyle(() => ({
    height: MIN_HEIGHT + MAX_HEIGHT * Math.max(animatedVolume.value, 0.06 * breath.value) * BAR_FACTORS[3],
  }));

  return (
    <View style={styles.disc} accessibilityLabel="实时听写中" testID="live-mic-recording">
      <Animated.View style={[styles.bar, firstBar]} />
      <Animated.View style={[styles.bar, secondBar]} />
      <Animated.View style={[styles.bar, thirdBar]} />
      <Animated.View style={[styles.bar, fourthBar]} />
    </View>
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
  bar: {
    width: 2.5,
    borderRadius: theme.borderRadius.full,
    backgroundColor: "#ffffff",
  },
}));
