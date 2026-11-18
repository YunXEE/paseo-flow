import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useSettings } from "@getpaseo/plugin/client";
import {
  Loading,
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Text } from "react-native";
import { boardSettingsDefinition, DEFAULT_BOARD_REPO } from "../../shared/board";

const REFRESH_OPTIONS = [
  { label: "15 秒", value: "15" },
  { label: "30 秒", value: "30" },
  { label: "60 秒", value: "60" },
  { label: "120 秒", value: "120" },
] as const;

export function SettingsScreen({ theme }: PluginSurfaceProps) {
  const settings = useSettings(boardSettingsDefinition);
  const [repoPath, setRepoPath] = useState(DEFAULT_BOARD_REPO);
  const [autoCommit, setAutoCommit] = useState(true);
  const [refreshSeconds, setRefreshSeconds] = useState("30");
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (settings.status !== "ready") return;
    setRepoPath(settings.values.repoPath);
    setAutoCommit(settings.values.autoCommit);
    setRefreshSeconds(String(settings.values.refreshSeconds));
    setMessage(null);
  }, [settings.status, settings.status === "ready" ? settings.revision : null]);

  if (settings.status === "loading") return <Loading />;

  if (settings.status === "error" || settings.status === "invalid") {
    return (
      <Text style={{ color: theme.colors.statusDanger, fontSize: 12, padding: 16 }}>
        {settings.error}
      </Text>
    );
  }

  async function save() {
    if (settings.status !== "ready") return;
    setMessage(null);
    const ok = await settings.save(
      {
        repoPath: repoPath.trim() || DEFAULT_BOARD_REPO,
        autoCommit,
        refreshSeconds: Number.parseInt(refreshSeconds, 10) || 30,
      },
      settings.revision,
    );
    setMessage(ok ? "已保存。下次打开画板时使用新设置。" : settings.saveError ?? "保存失败");
  }

  return (
    <>
      <SettingsSection title="版本存储">
        <SettingsCard>
          <SettingsInput
            label="数据仓库路径"
            hint="board.json 会写入这个 Git 仓库，每次保存自动提交。"
            initialValue={repoPath}
            onChangeText={setRepoPath}
            placeholder={DEFAULT_BOARD_REPO}
          />
          <SettingsSwitch
            label="自动提交"
            hint="保存画板后执行 git add + commit；不会自动 push。"
            value={autoCommit}
            onValueChange={setAutoCommit}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="刷新">
        <SettingsCard>
          <SettingsSelect
            label="画板自动刷新"
            hint="iPad 与桌面同时打开时，用这个间隔拉取其他设备的修改。"
            value={refreshSeconds}
            options={REFRESH_OPTIONS}
            onValueChange={setRefreshSeconds}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="操作">
        <SettingsCard>
          <SettingsAction
            label="保存设置"
            hint="仓库路径必须是已存在的 Git 仓库，或允许插件初始化。"
            actionLabel={settings.saving ? "保存中…" : "保存"}
            onPress={() => void save()}
            disabled={settings.saving}
          />
        </SettingsCard>
      </SettingsSection>

      {message ? (
        <Text
          style={{
            color: message.startsWith("已保存") ? theme.colors.statusSuccess : theme.colors.statusDanger,
            fontSize: 11,
          }}
        >
          {message}
        </Text>
      ) : null}

      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
        多端同步由 Paseo host 负责：iPad 连接同一个 daemon 即可看到同一份 board.json。Git 负责历史、
        回滚和可选的远程备份。
      </Text>
    </>
  );
}
