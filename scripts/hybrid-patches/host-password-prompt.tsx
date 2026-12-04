import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import {
  AdaptiveModalSheet,
  AdaptiveTextInput,
  type SheetHeader,
} from "@/components/adaptive-modal-sheet";
import { Button } from "@/components/ui/button";
import { i18n } from "@/i18n/i18next";
import { getHostRuntimeStore, useHosts } from "@/runtime/host-runtime";

// iOS 15 hybrid build: enter the daemon password for an already-paired host, in the app's own
// sheet (same look as the pairing-link password field). Copied into packages/app/src/hosts by
// scripts/patch-v0120-ios15.mjs step 18.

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

const CONNECT_TIMEOUT_MS = 20_000;
const FLEX_ONE_STYLE = { flex: 1 } as const;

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
  actions: {
    flexDirection: "row",
    gap: theme.spacing[3],
    marginTop: theme.spacing[2],
  },
}));

function HostPasswordSheetContent({
  request,
  visible,
}: {
  request: PromptRequest;
  visible: boolean;
}) {
  const { serverId, hostLabel } = request;
  const [password, setPassword] = useState("");
  const [phase, setPhase] = useState<"idle" | "saving" | "waiting">("idle");
  const [errorMessage, setErrorMessage] = useState(
    request.reason === "incorrect_password" ? hostAuthMessage("incorrect_password") : "",
  );
  const authFailure = useHostAuthFailure(serverId);
  const isOnline = useHostIsOnline(serverId);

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
    // Host unreachable for another reason: the password is saved, the runtime keeps retrying.
    const timer = setTimeout(closePrompt, CONNECT_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [phase]);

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
  const busy = phase !== "idle";

  return (
    <AdaptiveModalSheet
      header={header}
      visible={visible}
      onClose={closePrompt}
      testID="host-password-sheet"
    >
      <Text style={styles.helper}>{hostAuthMessage("password_required")}</Text>

      <View style={styles.field}>
        <Text style={styles.label}>{zh("主机密码", "Host password")}</Text>
        <AdaptiveTextInput
          testID="host-password-input"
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

      <View style={styles.actions}>
        <Button
          style={FLEX_ONE_STYLE}
          variant="secondary"
          onPress={closePrompt}
          testID="host-password-cancel"
          accessibilityRole="button"
          accessibilityLabel={zh("取消", "Cancel")}
        >
          {zh("取消", "Cancel")}
        </Button>
        <Button
          style={FLEX_ONE_STYLE}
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
    </AdaptiveModalSheet>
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
