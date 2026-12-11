import { useCallback, useEffect, useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";

const STORAGE_KEY = "paseo-ios15.live-dictation.v1";

export interface LiveDictationSettings {
  enabled: boolean;
  providerId: "doubao";
  providers: Record<string, Record<string, string>>;
  silenceStopMs: number;
}

const DEFAULT_SETTINGS: LiveDictationSettings = {
  enabled: false,
  providerId: "doubao",
  providers: {},
  silenceStopMs: 2500,
};

let current: LiveDictationSettings = DEFAULT_SETTINGS;
let loadStarted = false;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of Array.from(listeners)) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): LiveDictationSettings {
  return current;
}

async function load(): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<LiveDictationSettings>;
    current = {
      enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : false,
      providerId: parsed.providerId === "doubao" ? "doubao" : "doubao",
      providers:
        parsed.providers && typeof parsed.providers === "object" ? parsed.providers : {},
      silenceStopMs:
        typeof parsed.silenceStopMs === "number" ? parsed.silenceStopMs : 2500,
    };
    emit();
  } catch {
    // Keep defaults when storage is unavailable or the payload is corrupt.
  }
}

/** Synchronous read for non-React call sites; starts the one-time AsyncStorage load. */
export function getLiveDictationSettingsSnapshot(): LiveDictationSettings {
  if (!loadStarted) {
    loadStarted = true;
    void load();
  }
  return current;
}

export function useLiveDictationSettings(): {
  settings: LiveDictationSettings;
  update: (patch: Partial<LiveDictationSettings>) => void;
} {
  useEffect(() => {
    getLiveDictationSettingsSnapshot();
  }, []);

  const settings = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const update = useCallback((patch: Partial<LiveDictationSettings>) => {
    current = { ...current, ...patch };
    emit();
    void AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(current)).catch(() => undefined);
  }, []);

  return { settings, update };
}
