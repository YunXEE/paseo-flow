import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Modal } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Alert, Pressable, Text, View } from "react-native";
import type { BoardSnapshot, GitHistory } from "../../shared/board";
import { boardHistoryRpc } from "../../shared/board";
import { repoName } from "./helpers";

export function GitHistoryModal({
  open,
  snapshot,
  theme,
  onClose,
  onRestore,
}: {
  open: boolean;
  snapshot: BoardSnapshot;
  theme: PluginTheme;
  onClose(): void;
  onRestore(commit: string): Promise<{ ok: boolean; error?: string }>;
}) {
  const fetchHistory = useRpc(boardHistoryRpc);
  const [history, setHistory] = useState<GitHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setError(null);
    void fetchHistory({ limit: 30 })
      .then((next) => {
        if (!cancelled) setHistory(next);
      })
      .catch((reason) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => {
      cancelled = true;
    };
  }, [open, fetchHistory]);

  function confirmRestore(commit: string, subject: string) {
    Alert.alert("恢复画板版本", `将当前画板恢复为：${subject}\n\n这次恢复会新建一个提交，不会改写历史。`, [
      { text: "取消", style: "cancel" },
      {
        text: "恢复",
        style: "destructive",
        onPress: () => {
          setBusy(true);
          void onRestore(commit).then((result) => {
            setBusy(false);
            if (result.ok) onClose();
            else setError(result.error ?? "恢复失败");
          });
        },
      },
    ]);
  }

  const git = history?.git ?? snapshot.git;
  const commits = history?.commits ?? (git.lastCommit ? [git.lastCommit] : []);

  return (
    <Modal
      title="版本历史"
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Modal.Content>
        <View style={{ gap: 3 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "700" }}>
            {repoName(git.repoPath)} · {git.branch ?? "无分支"} · {git.head ?? "无提交"}
          </Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
            {git.repoPath}
          </Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
            {git.remote ? `remote: ${git.remote}` : "未配置 remote；提交只保存在本机"}
            {git.dirty ? " · 有未提交改动" : ""}
          </Text>
        </View>

        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
          每次保存画板都会自动提交 board.json。选择历史提交可恢复为新版本。
        </Text>

        {error ? <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>{error}</Text> : null}
        {git.error ? (
          <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>Git: {git.error}</Text>
        ) : null}

        <View style={{ gap: 6 }}>
          {commits.length === 0 ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
              还没有提交。保存一次画板就会创建第一个提交。
            </Text>
          ) : (
            commits.map((commit) => (
              <View
                key={commit.hash}
                style={{
                  gap: 5,
                  padding: 10,
                  borderRadius: 9,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  backgroundColor: theme.colors.surface1,
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
                  {commit.subject}
                </Text>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
                  {commit.shortHash} · {commit.author} · {new Date(commit.date).toLocaleString()}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => confirmRestore(commit.hash, commit.subject)}
                  style={{
                    alignSelf: "flex-start",
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 7,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    opacity: busy ? 0.5 : 1,
                  }}
                >
                  <Text style={{ color: theme.colors.accent, fontSize: 11 }}>恢复到这个版本</Text>
                </Pressable>
              </View>
            ))
          )}
        </View>
      </Modal.Content>
    </Modal>
  );
}
