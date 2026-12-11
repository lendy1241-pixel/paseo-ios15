import { Buffer } from "buffer";
import type { LiveAsrProvider, LiveAsrSession, LiveAsrSessionCallbacks } from "./types";

export interface DoubaoSettings {
  [key: string]: string;
  apiKey: string;
  resourceId: string;
  endpoint: string;
}

const DEFAULT_ENDPOINT = "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async";
const DEFAULT_RESOURCE_ID = "volc.seedasr.sauc.duration";
const CHUNK_BYTES = 6400;
const CONNECT_TIMEOUT_MS = 5000;
const FINISH_TIMEOUT_MS = 4000;

export interface DecodedFrame {
  msgType: number;
  flags: number;
  ser: number;
  comp: number;
  seq: number | null;
  payload: Uint8Array;
  errorCode?: number;
  errorMessage?: string;
}

function writeInt32BE(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = (value >>> 24) & 0xff;
  bytes[offset + 1] = (value >>> 16) & 0xff;
  bytes[offset + 2] = (value >>> 8) & 0xff;
  bytes[offset + 3] = value & 0xff;
}

function readInt32BE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] << 24) |
    (bytes[offset + 1] << 16) |
    (bytes[offset + 2] << 8) |
    bytes[offset + 3]
  );
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return readInt32BE(bytes, offset) >>> 0;
}

/** Header: [(version<<4)|headerSize, (msgType<<4)|flags, (ser<<4)|comp, 0] + optional seq + length. */
export function encodeFrame(
  payload: Uint8Array,
  msgType: number,
  flags: number,
  seq: number,
  ser: number,
  comp = 0,
): Uint8Array {
  const hasSeq = (flags & 1) !== 0;
  const out = new Uint8Array(4 + (hasSeq ? 4 : 0) + 4 + payload.length);
  out[0] = (1 << 4) | 1;
  out[1] = ((msgType & 0x0f) << 4) | (flags & 0x0f);
  out[2] = ((ser & 0x0f) << 4) | (comp & 0x0f);
  out[3] = 0;
  let offset = 4;
  if (hasSeq) {
    writeInt32BE(out, offset, seq);
    offset += 4;
  }
  writeInt32BE(out, offset, payload.length);
  offset += 4;
  out.set(payload, offset);
  return out;
}

export function decodeFrame(bytes: Uint8Array): DecodedFrame {
  if (bytes.length < 4) throw new Error("识别回包过短");
  const headerSize = (bytes[0] & 0x0f) * 4;
  const msgType = (bytes[1] >> 4) & 0x0f;
  const flags = bytes[1] & 0x0f;
  const ser = (bytes[2] >> 4) & 0x0f;
  const comp = bytes[2] & 0x0f;
  let offset = headerSize;
  if (msgType === 15) {
    if (bytes.length < offset + 8) throw new Error("错误帧过短");
    const code = readUint32BE(bytes, offset);
    const length = readUint32BE(bytes, offset + 4);
    const start = offset + 8;
    const payload = bytes.slice(start, start + length);
    return {
      msgType,
      flags,
      ser,
      comp,
      seq: null,
      payload,
      errorCode: code,
      errorMessage: Buffer.from(payload).toString("utf8"),
    };
  }
  let seq: number | null = null;
  if ((flags & 1) !== 0) {
    if (bytes.length < offset + 4) throw new Error("回包缺少序号");
    seq = readInt32BE(bytes, offset);
    offset += 4;
  }
  if (bytes.length < offset + 4) throw new Error("回包缺少长度");
  const length = readUint32BE(bytes, offset);
  const start = offset + 4;
  if (bytes.length < start + length) throw new Error("回包内容不完整");
  return { msgType, flags, ser, comp, seq, payload: bytes.slice(start, start + length) };
}

export function encodeFirstFrame(): Uint8Array {
  const request = {
    user: { uid: "paseo-phone" },
    audio: { format: "pcm", codec: "raw", rate: 16000, bits: 16, channel: 1 },
    request: {
      model_name: "bigmodel",
      enable_itn: true,
      enable_punc: true,
      enable_ddc: true,
      show_utterances: true,
      result_type: "full",
    },
  };
  return encodeFrame(Buffer.from(JSON.stringify(request), "utf8"), 1, 1, 1, 1, 0);
}

/** `seq` is the positive wire sequence; the last audio frame carries its negative value. */
export function encodeAudioFrame(pcm: Uint8Array, seq: number, last: boolean): Uint8Array {
  return encodeFrame(pcm, 2, last ? 3 : 1, last ? -seq : seq, 0, 0);
}

function uuid(): string {
  const bytes = new Uint8Array(16);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

class DoubaoSession implements LiveAsrSession {
  private ws: WebSocket | null = null;
  private opened = false;
  private cancelled = false;
  private finished = false;
  private pending = new Uint8Array(0);
  private seq = 2;
  private lastText = "";
  private finalText: string | null = null;
  private readonly finalWaiters: Array<(text: string) => void> = [];

  constructor(
    private readonly settings: DoubaoSettings,
    private readonly callbacks: LiveAsrSessionCallbacks,
  ) {}

  /** Detach every native callback so a late native event cannot re-enter a dead session. */
  private detachWs(): void {
    const ws = this.ws;
    if (!ws) return;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
  }

  private closeAndDetach(reason: string): void {
    this.detachWs();
    try {
      this.ws?.close(1000, reason);
    } catch {
      // ignore close failures after a completed / cancelled session
    }
  }

  async connect(): Promise<void> {
    const headers: Record<string, string> = {
      "X-Api-Key": this.settings.apiKey,
      "X-Api-Resource-Id": this.settings.resourceId || DEFAULT_RESOURCE_ID,
      "X-Api-Connect-Id": uuid(),
      "X-Api-Request-Id": uuid(),
    };
    // React Native's WebSocket accepts an options object with headers as the third argument.
    const WsWithHeaders = WebSocket as unknown as new (
      url: string,
      protocols: string[] | undefined,
      options: { headers: Record<string, string> },
    ) => WebSocket;
    const ws = new WsWithHeaders(this.settings.endpoint || DEFAULT_ENDPOINT, undefined, { headers });
    this.ws = ws;
    ws.binaryType = "arraybuffer";

    let resolveOpen: (() => void) | null = null;
    let rejectOpen: ((error: Error) => void) | null = null;
    const opened = new Promise<void>((resolve, reject) => {
      resolveOpen = resolve;
      rejectOpen = reject;
    });
    opened.catch(() => undefined);

    ws.onopen = () => {
      if (this.cancelled) {
        this.closeAndDetach("cancel");
        return;
      }
      this.opened = true;
      try {
        ws.send(encodeFirstFrame());
      } catch (error) {
        this.callbacks.onError(error instanceof Error ? error : new Error(String(error)));
      }
      resolveOpen?.();
      // finish() may have run before the handshake completed; send its tail frame now.
      this.drain(this.finished);
    };
    ws.onmessage = (event: { data: unknown }) => this.onMessage(event.data);
    ws.onerror = () => {
      const error = new Error("实时听写连接错误");
      this.callbacks.onError(error);
      rejectOpen?.(error);
    };
    ws.onclose = (event: { code: number }) => {
      this.opened = false;
      if (this.cancelled || this.finished) return;
      const error = new Error("实时听写连接已关闭 (" + String(event.code) + ")");
      this.callbacks.onError(error);
      rejectOpen?.(error);
      this.resolveFinal(this.lastText);
    };

    let connectTimer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    const timeout = new Promise<never>((_resolve, reject) => {
      connectTimer = setTimeout(() => {
        timedOut = true;
        reject(new Error("实时听写连接超时"));
      }, CONNECT_TIMEOUT_MS);
    });
    try {
      await Promise.race([opened, timeout]);
    } catch (error) {
      if (timedOut) this.closeAndDetach("timeout");
      throw error;
    } finally {
      if (connectTimer !== undefined) clearTimeout(connectTimer);
    }
  }

  pushPcm16(chunk: Uint8Array): void {
    if (this.cancelled || this.finished || chunk.length === 0) return;
    const merged = new Uint8Array(this.pending.length + chunk.length);
    merged.set(this.pending);
    merged.set(chunk, this.pending.length);
    this.pending = merged;
    this.drain(false);
  }

  async finish(): Promise<string> {
    if (this.cancelled || this.finished) return this.lastText;
    this.finished = true;
    this.drain(true);
    let finishTimer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<string>((resolve) => {
      finishTimer = setTimeout(() => resolve(this.lastText), FINISH_TIMEOUT_MS);
    });
    let final: string;
    try {
      final = await Promise.race([this.waitFinal(), timeout]);
    } finally {
      if (finishTimer !== undefined) clearTimeout(finishTimer);
    }
    this.closeAndDetach("done");
    return final || this.lastText;
  }

  cancel(): void {
    if (this.cancelled) return;
    this.cancelled = true;
    this.closeAndDetach("cancel");
    this.resolveFinal(this.lastText);
  }

  private drain(final: boolean): void {
    if (!this.opened || !this.ws) return;
    while (this.pending.length >= CHUNK_BYTES) {
      this.sendAudio(this.pending.subarray(0, CHUNK_BYTES), false);
      this.pending = this.pending.slice(CHUNK_BYTES);
    }
    if (final) {
      const tail = new Uint8Array(CHUNK_BYTES);
      tail.set(this.pending);
      this.sendAudio(tail, true);
      this.pending = new Uint8Array(0);
    }
  }

  private sendAudio(pcm: Uint8Array, last: boolean): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(encodeAudioFrame(pcm, this.seq, last));
      this.seq += 1;
    } catch (error) {
      // A native send failure must never escape into a native callback.
      this.callbacks.onError(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private onMessage(raw: unknown): void {
    if (this.cancelled) return;
    let bytes: Uint8Array;
    if (raw instanceof ArrayBuffer) {
      bytes = new Uint8Array(raw);
    } else if (raw instanceof Uint8Array) {
      bytes = raw;
    } else {
      return;
    }
    try {
      const frame = decodeFrame(bytes);
      if (frame.msgType === 15) {
        const code = frame.errorCode ?? 0;
        const message = frame.errorMessage || "未知错误";
        this.callbacks.onError(new Error("识别失败 (" + String(code) + "): " + message));
        this.resolveFinal(this.lastText);
        return;
      }
      if (frame.comp === 1) {
        this.callbacks.onError(new Error("识别服务返回压缩帧，暂不支持"));
        return;
      }
      if (frame.msgType !== 9) return;
      let text = "";
      try {
        const parsed = JSON.parse(Buffer.from(frame.payload).toString("utf8")) as {
          result?: { text?: string };
        };
        text = parsed && parsed.result && typeof parsed.result.text === "string" ? parsed.result.text : "";
      } catch {
        // ignore a malformed result payload
      }
      if (text) {
        this.lastText = text;
        this.callbacks.onPartial(text);
      }
      if (frame.flags === 2 || frame.flags === 3) {
        this.resolveFinal(text || this.lastText);
      }
    } catch (error) {
      this.callbacks.onError(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private waitFinal(): Promise<string> {
    if (this.finalText !== null) return Promise.resolve(this.finalText);
    return new Promise<string>((resolve) => this.finalWaiters.push(resolve));
  }

  private resolveFinal(text: string): void {
    if (this.finalText !== null) return;
    this.finalText = text;
    for (const waiter of this.finalWaiters.splice(0)) waiter(text);
  }
}

export const doubao: LiveAsrProvider<DoubaoSettings> = {
  id: "doubao",
  label: "豆包流式语音识别 2.0",
  fields: [
    {
      key: "apiKey",
      label: "API Key",
      secret: true,
      placeholder: "填入豆包控制台的 API Key",
    },
    { key: "resourceId", label: "Resource ID", defaultValue: DEFAULT_RESOURCE_ID },
    { key: "endpoint", label: "WebSocket 地址", defaultValue: DEFAULT_ENDPOINT },
  ],
  isConfigured(settings: DoubaoSettings): boolean {
    return Boolean(settings.apiKey && settings.apiKey.trim());
  },
  createSession(settings: DoubaoSettings, callbacks: LiveAsrSessionCallbacks): LiveAsrSession {
    return new DoubaoSession(settings, callbacks);
  },
};
