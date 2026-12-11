import { useCallback } from "react";
import {
  SettingsCard,
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
} from "@/components/settings";
import { Switch } from "@/components/ui/switch";
import { LIVE_ASR_PROVIDERS, getLiveAsrProvider } from "./providers";
import type { LiveDictationSettings } from "./settings";
import { useLiveDictationSettings } from "./settings";

const SILENCE_OPTIONS = [
  { label: "2 秒", value: "2000" },
  { label: "2.5 秒", value: "2500" },
  { label: "4 秒", value: "4000" },
];

/** Local-only card; it never reads from or writes to the desktop daemon. */
export function LiveDictationSettingsCard() {
  const { settings, update } = useLiveDictationSettings();
  const providers = Object.values(LIVE_ASR_PROVIDERS);
  const provider = getLiveAsrProvider(settings.providerId) ?? providers[0];
  const values = settings.providers[provider.id] ?? {};

  const setProviderValue = useCallback(
    (providerId: string, key: string, value: string, secret: boolean) => {
      if (secret && value.length === 0) return;
      update({
        providers: {
          ...settings.providers,
          [providerId]: { ...(settings.providers[providerId] ?? {}), [key]: value },
        },
      });
    },
    [settings.providers, update],
  );

  return (
    <SettingsSection title="手机实时听写" testID="live-dictation-settings">
      <SettingsCard>
        <SettingsRow
          label="启用（边说边出字）"
          hint="只在本机保存，直接连接识别服务，不经过电脑。"
        >
          <Switch
            value={settings.enabled}
            onValueChange={(enabled) => update({ enabled })}
            accessibilityLabel="启用手机实时听写"
          />
        </SettingsRow>
        <SettingsSelect
          label="识别服务"
          value={settings.providerId}
          options={providers.map((item) => ({ label: item.label, value: item.id }))}
          onValueChange={(id) =>
            update({ providerId: id as LiveDictationSettings["providerId"] })
          }
        />
        {provider.fields.map((field) => {
          const saved = values[field.key] ?? "";
          return (
            <SettingsInput
              key={`${provider.id}:${field.key}`}
              label={field.label}
              hint={field.secret && saved ? "已保存（留空不修改）" : undefined}
              initialValue={field.secret ? "" : saved || field.defaultValue || ""}
              onChangeText={(value) =>
                setProviderValue(provider.id, field.key, value, Boolean(field.secret))
              }
              placeholder={
                field.placeholder ?? (field.secret && saved ? "已保存" : undefined)
              }
              secureTextEntry={Boolean(field.secret)}
            />
          );
        })}
        <SettingsSelect
          label="静音自动停止"
          value={String(settings.silenceStopMs)}
          options={SILENCE_OPTIONS}
          onValueChange={(value) => update({ silenceStopMs: Number(value) })}
        />
      </SettingsCard>
    </SettingsSection>
  );
}
