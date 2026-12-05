import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Keyboard, Text, View } from "react-native";
import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetView,
  type BottomSheetBackdropProps,
} from "@gorhom/bottom-sheet";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StyleSheet, useUnistyles } from "react-native-unistyles";
import {
  AdaptiveTextInput,
  SheetHeaderView,
  SHEET_HORIZONTAL_PADDING_SCALE,
  type SheetHeader,
} from "@/components/adaptive-modal-sheet";
import { Button } from "@/components/ui/button";
import { BottomSheetScope, type AttachSheetContentDrag } from "@/components/ui/bottom-sheet-scope";
import { i18n } from "@/i18n/i18next";
import { getHostRuntimeStore, useHosts } from "@/runtime/host-runtime";

// iOS 15 hybrid build: enter the daemon password for an already-paired host, in the app's own
// sheet style (same input/button as the pairing-link password field). The sheet cannot be
// dismissed (no backdrop tap, no swipe, no close button): a dismissed prompt left the agent screen
// stuck on "正在重新连接". It closes once the host is online again.
// The input must be Gorhom's BottomSheetTextInput (BottomSheetScope + variant="bottom-sheet"):
// Gorhom only moves the sheet above the keyboard once a sheet input reports focus; a plain
// TextInput left the sheet under the keyboard with no way out (R5 bug). Copied into
// packages/app/src/hosts by scripts/patch-v0120-ios15.mjs step 18.

export type HostAuthFailure = "password_required" | "incorrect_password";

interface PromptRequest {
  id: number;
  serverId: string;
  hostLabel: string;
  reason: HostAuthFailure;
}

interface PromptState {
  request: PromptRequest | null;
  visible: boolean;
}

/** Host unreachable for another reason: the password is saved and the runtime keeps retrying. */
const CONNECT_TIMEOUT_MS = 20_000;

const lastPromptedReason = new Map<string, HostAuthFailure | null>();
const promptListeners = new Set<() => void>();
let promptState: PromptState = { request: null, visible: false };
let nextRequestId = 1;

function setPromptState(next: PromptState): void {
  promptState = next;
  for (const listener of promptListeners) listener();
}

function subscribePrompt(listener: () => void): () => void {
  promptListeners.add(listener);
  return () => {
    promptListeners.delete(listener);
  };
}

function getPromptState(): PromptState {
  return promptState;
}

function isChinese(): boolean {
  return (i18n.language ?? "").toLowerCase().startsWith("zh");
}

function zh(chinese: string, english: string): string {
  return isChinese() ? chinese : english;
}

export function hostAuthTitle(reason: HostAuthFailure, hostLabel: string): string {
  return reason === "incorrect_password"
    ? zh(`${hostLabel} 密码错误`, `Incorrect password for ${hostLabel}`)
    : zh(`${hostLabel} 需要密码`, `${hostLabel} requires a password`);
}

export function hostAuthMessage(reason: HostAuthFailure): string {
  return reason === "incorrect_password"
    ? zh(
        "电脑端拒绝了已保存的密码，请重新输入守护进程密码。",
        "The host rejected the saved password. Enter the daemon password again.",
      )
    : zh(
        "电脑端已开启远程连接密码，请输入守护进程密码后连接。",
        "This host requires its daemon password to connect.",
      );
}

function hostLabelFor(serverId: string): string {
  return (
    getHostRuntimeStore()
      .getHosts()
      .find((host) => host.serverId === serverId)?.label || serverId
  );
}

async function submitHostPassword(serverId: string, password: string): Promise<void> {
  const store = getHostRuntimeStore();
  const current = store.getHosts().find((host) => host.serverId === serverId);
  lastPromptedReason.delete(serverId);
  if (current?.password === password) {
    // Same value again: clear it first so the runtime sees a change and re-probes.
    await store.setHostPassword(serverId, "");
  }
  await store.setHostPassword(serverId, password);
}

/** Opens the password sheet. A sheet already open (for any host) is left as it is. */
export function promptHostPassword(
  serverId: string,
  hostLabel: string,
  reason: HostAuthFailure,
): void {
  if (promptState.visible) return;
  setPromptState({
    request: { id: nextRequestId++, serverId, hostLabel, reason },
    visible: true,
  });
}

function closePrompt(): void {
  if (!promptState.visible) return;
  setPromptState({ request: promptState.request, visible: false });
}

export function useHostAuthFailure(serverId: string | null | undefined): HostAuthFailure | null {
  const store = getHostRuntimeStore();
  const key = serverId ?? "";
  return useSyncExternalStore(
    (onStoreChange) => store.subscribe(key, onStoreChange),
    () => (key ? (store.getSnapshot(key)?.authFailureReason ?? null) : null),
    () => (key ? (store.getSnapshot(key)?.authFailureReason ?? null) : null),
  );
}

function useHostIsOnline(serverId: string): boolean {
  const store = getHostRuntimeStore();
  return useSyncExternalStore(
    (onStoreChange) => store.subscribe(serverId, onStoreChange),
    () => store.getSnapshot(serverId)?.connectionStatus === "online",
    () => store.getSnapshot(serverId)?.connectionStatus === "online",
  );
}

const styles = StyleSheet.create((theme) => ({
  body: {
    paddingHorizontal: theme.spacing[SHEET_HORIZONTAL_PADDING_SCALE],
    paddingTop: theme.spacing[2],
    gap: theme.spacing[4],
  },
  helper: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
  },
  field: {
    gap: theme.spacing[2],
  },
  label: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
    fontWeight: theme.fontWeight.medium,
  },
  input: {
    backgroundColor: theme.colors.surface2,
    borderRadius: theme.borderRadius.lg,
    paddingHorizontal: theme.spacing[4],
    paddingVertical: theme.spacing[3],
    color: theme.colors.foreground,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  error: {
    color: theme.colors.destructive,
    fontSize: theme.fontSize.base,
  },
}));

const NOOP = () => {};
const NO_CONTENT_DRAG: AttachSheetContentDrag = () => NOOP;

function renderBlockingBackdrop(props: BottomSheetBackdropProps) {
  // Dims the app and swallows taps: the prompt can't be dismissed by tapping outside it.
  return (
    <BottomSheetBackdrop
      {...props}
      opacity={0.45}
      appearsOnIndex={0}
      disappearsOnIndex={-1}
      pressBehavior="none"
      onPress={Keyboard.dismiss}
    />
  );
}

function HostPasswordSheetContent({
  request,
  visible,
}: {
  request: PromptRequest;
  visible: boolean;
}) {
  const { serverId, hostLabel } = request;
  const { theme } = useUnistyles();
  const insets = useSafeAreaInsets();
  const sheetRef = useRef<BottomSheetModal>(null);
  const [password, setPassword] = useState("");
  const [phase, setPhase] = useState<"idle" | "saving" | "waiting">("idle");
  const [errorMessage, setErrorMessage] = useState("");
  const authFailure = useHostAuthFailure(serverId);
  const isOnline = useHostIsOnline(serverId);

  useEffect(() => {
    if (visible) sheetRef.current?.present();
    else sheetRef.current?.dismiss();
  }, [visible]);

  // Something else took the sheet off the modal stack while it is still needed: put it back.
  const handleDismiss = useCallback(() => {
    const state = getPromptState();
    if (state.visible && state.request?.id === request.id) {
      setTimeout(() => sheetRef.current?.present(), 300);
    }
  }, [request.id]);

  // After the new password is saved, wait for the runtime's verdict.
  useEffect(() => {
    if (phase !== "waiting") return;
    if (isOnline) {
      closePrompt();
      return;
    }
    if (authFailure) {
      setPhase("idle");
      setErrorMessage(
        authFailure === "incorrect_password"
          ? zh("密码错误，请重新输入。", "Incorrect password. Try again.")
          : hostAuthMessage(authFailure),
      );
    }
  }, [authFailure, isOnline, phase]);

  useEffect(() => {
    if (phase !== "waiting") return;
    const timer = setTimeout(closePrompt, CONNECT_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [phase]);

  // Connected some other way (e.g. the password was fixed on the desktop): nothing left to ask.
  useEffect(() => {
    if (visible && isOnline && !authFailure) closePrompt();
  }, [authFailure, isOnline, visible]);

  const handleSubmit = useCallback(async () => {
    if (phase !== "idle") return;
    if (!password) {
      setErrorMessage(zh("请输入密码。", "Enter the password."));
      return;
    }
    setErrorMessage("");
    setPhase("saving");
    try {
      await submitHostPassword(serverId, password);
      setPhase("waiting");
    } catch (error) {
      setPhase("idle");
      setErrorMessage(error instanceof Error ? error.message : String(error));
    }
  }, [password, phase, serverId]);

  const handleSubmitPress = useCallback(() => {
    void handleSubmit();
  }, [handleSubmit]);

  const header = useMemo<SheetHeader>(
    () => ({ title: hostAuthTitle(request.reason, hostLabel) }),
    [hostLabel, request.reason],
  );
  const backgroundStyle = useMemo(
    () => ({
      backgroundColor: theme.colors.surface0,
      borderTopLeftRadius: theme.borderRadius["2xl"],
      borderTopRightRadius: theme.borderRadius["2xl"],
    }),
    [theme],
  );
  const bodyStyle = useMemo(
    () => [styles.body, { paddingBottom: insets.bottom + theme.spacing[4] }],
    [insets.bottom, theme],
  );
  const busy = phase !== "idle";

  return (
    <BottomSheetModal
      ref={sheetRef}
      enableDynamicSizing
      enablePanDownToClose={false}
      enableHandlePanningGesture={false}
      enableContentPanningGesture={false}
      handleComponent={null}
      backdropComponent={renderBlockingBackdrop}
      backgroundStyle={backgroundStyle}
      keyboardBehavior="interactive"
      keyboardBlurBehavior="restore"
      stackBehavior="push"
      onDismiss={handleDismiss}
    >
      <BottomSheetScope attachContentDrag={NO_CONTENT_DRAG}>
        <BottomSheetView testID="host-password-sheet">
          <SheetHeaderView header={header} onClose={NOOP} showCloseButton={false} />
          <View style={bodyStyle}>
            <Text style={styles.helper}>{hostAuthMessage(request.reason)}</Text>

            <View style={styles.field}>
              <Text style={styles.label}>{zh("主机密码", "Host password")}</Text>
              <AdaptiveTextInput
                testID="host-password-input"
                variant="bottom-sheet"
                accessibilityLabel={zh("主机密码", "Host password")}
                placeholder={zh("主机密码", "Host password")}
                onChangeText={setPassword}
                onSubmitEditing={handleSubmitPress}
                returnKeyType="go"
                autoFocus
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry
                editable={!busy}
                style={styles.input}
              />
              {errorMessage ? <Text style={styles.error}>{errorMessage}</Text> : null}
            </View>

            <Button
              variant="default"
              onPress={handleSubmitPress}
              disabled={busy}
              testID="host-password-submit"
              accessibilityRole="button"
              accessibilityLabel={zh("连接", "Connect")}
            >
              {busy ? zh("连接中…", "Connecting…") : zh("连接", "Connect")}
            </Button>
          </View>
        </BottomSheetView>
      </BottomSheetScope>
    </BottomSheetModal>
  );
}

function HostPasswordSheet() {
  const { request, visible } = useSyncExternalStore(
    subscribePrompt,
    getPromptState,
    getPromptState,
  );
  if (!request) return null;
  return <HostPasswordSheetContent key={request.id} request={request} visible={visible} />;
}

/** Opens the sheet once per auth failure of any saved host. Mounted in AppShell. */
export function HostPasswordPromptWatcher() {
  const hosts = useHosts();
  useEffect(() => {
    const store = getHostRuntimeStore();
    const unsubscribes = hosts.map((host) => {
      const check = () => {
        const reason = store.getSnapshot(host.serverId)?.authFailureReason ?? null;
        if (!reason) {
          lastPromptedReason.set(host.serverId, null);
          return;
        }
        if (lastPromptedReason.get(host.serverId) === reason) return;
        // An open sheet for this host shows the failure itself; don't queue another one.
        const open = promptState.visible ? promptState.request : null;
        if (open && open.serverId !== host.serverId) return;
        lastPromptedReason.set(host.serverId, reason);
        if (open) return;
        setTimeout(() => promptHostPassword(host.serverId, host.label || host.serverId, reason), 0);
      };
      check();
      return store.subscribe(host.serverId, check);
    });
    return () => {
      for (const unsubscribe of unsubscribes) unsubscribe();
    };
  }, [hosts]);
  return <HostPasswordSheet />;
}

export function HostPasswordButton({
  serverId,
  serverLabel,
}: {
  serverId: string;
  serverLabel?: string;
}) {
  const reason = useHostAuthFailure(serverId);
  if (!reason) return null;
  const label = zh("输入主机密码", "Enter host password");
  return (
    <Button
      variant="default"
      onPress={() => promptHostPassword(serverId, serverLabel ?? hostLabelFor(serverId), reason)}
      testID="host-password-button"
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      {label}
    </Button>
  );
}
