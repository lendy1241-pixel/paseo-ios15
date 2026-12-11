import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { Buffer } from "buffer";
import { useDictationAudioSource } from "@/hooks/use-dictation-audio-source";
import { getLiveAsrProvider } from "./providers";
import type { LiveAsrSession, LiveAsrSessionCallbacks } from "./providers/types";
import { useLiveDictationSettings } from "./settings";

export interface UseLiveDictationOptions {
  onText(fullText: string): void;
  onFinish(finalText: string): void;
  onError(error: Error): void;
}

const NOISE_WINDOW_MS = 300;
const NO_SPEECH_TIMEOUT_MS = 8000;

export function useLiveDictation({
  onText,
  onFinish,
  onError,
}: UseLiveDictationOptions): {
  isAvailable: boolean;
  isActive: boolean;
  volume: number;
  start(): void;
  stop(): void;
  cancel(): void;
} {
  const { settings } = useLiveDictationSettings();
  const provider = getLiveAsrProvider(settings.providerId);
  const providerSettings = settings.providers[settings.providerId] ?? {};
  const isAvailable = Boolean(
    settings.enabled && provider && provider.isConfigured(providerSettings),
  );

  const [isActive, setIsActive] = useState(false);
  const [volume, setVolume] = useState(0);

  const callbacksRef = useRef({ onText, onFinish, onError });
  callbacksRef.current = { onText, onFinish, onError };

  const activeRef = useRef(false);
  const sessionRef = useRef<LiveAsrSession | null>(null);
  // R24: each start() gets a unique run id; late callbacks from an older run are dropped.
  const runIdRef = useRef(0);
  // Session handed to finish() on stop(); cancelled if a new run starts before it resolves.
  const finishingRef = useRef<LiveAsrSession | null>(null);
  const stopRef = useRef<() => void>(() => undefined);
  const cancelRef = useRef<() => void>(() => undefined);
  const noiseFloorRef = useRef(0);
  const noiseSamplesRef = useRef(0);
  const speechDetectedRef = useRef(false);
  const belowSinceRef = useRef<number | null>(null);
  const startedAtRef = useRef(0);

  const handlePcmSegment = useCallback(
    (base64: string) => {
      if (!activeRef.current) return;
      const session = sessionRef.current;
      if (!session) return;
      const pcm = Buffer.from(base64, "base64");
      if (pcm.length < 2) return;

      let sum = 0;
      for (let offset = 0; offset + 1 < pcm.length; offset += 2) {
        const sample = pcm.readInt16LE(offset);
        sum += sample * sample;
      }
      const rms = Math.sqrt(sum / (pcm.length / 2)) / 32768;
      const elapsed = Date.now() - startedAtRef.current;
      if (elapsed <= NOISE_WINDOW_MS) {
        noiseSamplesRef.current += 1;
        noiseFloorRef.current += (rms - noiseFloorRef.current) / noiseSamplesRef.current;
      }
      // Cap the floor so speaking during the first 300ms cannot make speech undetectable.
      const threshold = Math.max(0.012, Math.min(noiseFloorRef.current * 3, 0.04));
      if (rms > threshold) {
        speechDetectedRef.current = true;
        belowSinceRef.current = null;
      } else if (speechDetectedRef.current && belowSinceRef.current === null) {
        belowSinceRef.current = Date.now();
      }
      setVolume(Math.min(1, rms * 8));

      session.pushPcm16(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength));

      if (
        speechDetectedRef.current &&
        belowSinceRef.current !== null &&
        Date.now() - belowSinceRef.current >= settings.silenceStopMs
      ) {
        stopRef.current();
      } else if (!speechDetectedRef.current && elapsed >= NO_SPEECH_TIMEOUT_MS) {
        cancelRef.current();
      }
    },
    [settings.silenceStopMs],
  );

  const handleInterruption = useCallback(() => {
    cancelRef.current();
  }, []);

  const audio = useDictationAudioSource({
    onPcmSegment: handlePcmSegment,
    onInterruption: handleInterruption,
  });

  const stop = useCallback(() => {
    if (!activeRef.current) return;
    activeRef.current = false;
    setIsActive(false);
    setVolume(0);
    const session = sessionRef.current;
    sessionRef.current = null;
    void audio.stop().catch(() => undefined);
    if (!session) return;
    const runId = runIdRef.current;
    finishingRef.current = session;
    void session
      .finish()
      .then((finalText) => {
        if (runId !== runIdRef.current) return;
        if (finishingRef.current === session) finishingRef.current = null;
        if (finalText) callbacksRef.current.onFinish(finalText);
      })
      .catch((error: unknown) => {
        if (runId !== runIdRef.current) return;
        if (finishingRef.current === session) finishingRef.current = null;
        callbacksRef.current.onError(
          error instanceof Error ? error : new Error(String(error)),
        );
      });
  }, [audio]);

  const cancel = useCallback(() => {
    if (!activeRef.current && !sessionRef.current) return;
    // Invalidate this run so a pending finish()/partial result can never land later.
    runIdRef.current += 1;
    finishingRef.current = null;
    activeRef.current = false;
    setIsActive(false);
    setVolume(0);
    const session = sessionRef.current;
    sessionRef.current = null;
    session?.cancel();
    void audio.stop().catch(() => undefined);
  }, [audio]);

  stopRef.current = stop;
  cancelRef.current = cancel;

  const start = useCallback(() => {
    if (activeRef.current || !isAvailable || !provider) return;
    // A previous stop() may still be draining its finish() promise; cancel it before
    // its callbacks can touch the new run's session ref.
    const finishing = finishingRef.current;
    if (finishing) {
      finishingRef.current = null;
      finishing.cancel();
    }
    runIdRef.current += 1;
    const runId = runIdRef.current;
    activeRef.current = true;
    setIsActive(true);
    setVolume(0);
    noiseFloorRef.current = 0;
    noiseSamplesRef.current = 0;
    speechDetectedRef.current = false;
    belowSinceRef.current = null;
    startedAtRef.current = Date.now();

    // Report at most one error per session (ws onerror + connect rejection would double-toast).
    let errorReported = false;
    const reportError = (error: unknown) => {
      if (runId !== runIdRef.current || errorReported) return;
      errorReported = true;
      callbacksRef.current.onError(error instanceof Error ? error : new Error(String(error)));
      cancelRef.current();
    };
    const callbacks: LiveAsrSessionCallbacks = {
      onPartial: (text) => {
        if (runId !== runIdRef.current) return;
        // Recognised text proves the user is speaking even if the RMS gate missed it.
        if (text) speechDetectedRef.current = true;
        callbacksRef.current.onText(text);
      },
      onError: reportError,
    };
    const session = provider.createSession(providerSettings, callbacks);
    sessionRef.current = session;
    void session.connect().catch(reportError);
    // Start the microphone in parallel; PCM arriving before the socket opens is buffered.
    void audio
      .start()
      .then(() => {
        // start() may resolve after stop()/cancel() already requested the mic to stop.
        if (runId !== runIdRef.current || !activeRef.current) {
          void audio.stop().catch(() => undefined);
        }
      })
      .catch(reportError);
  }, [audio, isAvailable, provider, providerSettings]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "active" && activeRef.current) stopRef.current();
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => () => cancelRef.current(), []);

  return { isAvailable, isActive, volume, start, stop, cancel };
}
