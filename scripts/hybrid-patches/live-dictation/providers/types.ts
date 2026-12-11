export interface LiveAsrSessionCallbacks {
  onPartial(text: string): void;
  onError(error: Error): void;
}

export interface LiveAsrSession {
  connect(): Promise<void>;
  pushPcm16(chunk: Uint8Array): void;
  finish(): Promise<string>;
  cancel(): void;
}

export interface LiveAsrProvider<S = Record<string, string>> {
  id: string;
  label: string;
  fields: Array<{
    key: keyof S & string;
    label: string;
    secret?: boolean;
    placeholder?: string;
    defaultValue?: string;
  }>;
  isConfigured(settings: S): boolean;
  createSession(settings: S, callbacks: LiveAsrSessionCallbacks): LiveAsrSession;
}
