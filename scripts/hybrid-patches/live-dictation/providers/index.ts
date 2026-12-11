import { doubao } from "./doubao";
import type { LiveAsrProvider } from "./types";

/** Add another streaming ASR service by creating a new file and registering it here. */
export const LIVE_ASR_PROVIDERS = {
  doubao,
} as const;

export type LiveAsrProviderId = keyof typeof LIVE_ASR_PROVIDERS;

export function getLiveAsrProvider(id: string): LiveAsrProvider | null {
  const provider = (LIVE_ASR_PROVIDERS as unknown as Record<string, LiveAsrProvider | undefined>)[id];
  return provider ?? null;
}

export type { LiveAsrProvider, LiveAsrSession, LiveAsrSessionCallbacks } from "./types";
