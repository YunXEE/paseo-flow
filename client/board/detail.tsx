import type { PluginTheme } from "@getpaseo/plugin";
import { Modal, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import React from "react";
import { Alert, Pressable, Text, View } from "react-native";
import type { BoardSnapshot, BoardSystem, Priority, Stage } from "../../shared/board";
import { PRIORITIES, PRIORITY_LABELS, STAGES, STAGE_LABELS } from "../../shared/board";
import { priorityColor, stageColor, workspaceLabel } from "./helpers";

function cloneSystem(system: BoardSystem): BoardSystem {
  return {
    ...system,
    workspaceIds: [...system.workspaceIds],
    agentIds: [...system.agentIds],
    milestones: system.milestones.map((milestone) => ({ ...milestone })),
    links: system.links.map((link) => ({ ...link })),
  };
}

function inputStyle(theme: PluginTheme) {
  return {
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: theme.colors.foreground,
    backgroundColor: theme.colors.surface0,
    fontSize: 13,
  } as const;
}

function Field({
  label,
  theme,
  children,
}: {
  label: string;
  theme: PluginTheme;
  children: React.ReactNode;
}) {
  return (
    <View style={{ gap: 5 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
        {label}
      </Text>
      {children}
    </View>
  );
}

export function SystemEditor({
  system,
  snapshot,
  theme,
  onClose,
  onSave,
  onDelete,
  onFlows,
}: {
  system: BoardSystem;
  snapshot: BoardSnapshot;
  theme: PluginTheme;
  onClose(): void;
  onFlows?: () => void;
  onSave(system: BoardSystem): Promise<{ ok: boolean; error?: string }>;
  onDelete(system: BoardSystem): Promise<boolean>;
}) {
  const [draft, setDraft] = React.useState<BoardSystem>(() => cloneSystem(system));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setDraft(cloneSystem(system));
    setError(null);
  }, [system.id]);

  function patch(values: Partial<BoardSystem>) {
    setDraft((current) => ({ ...current, ...values }));
  }

  async function save() {
    if (draft.workspaceIds.length !== 1) {
      setError("系统严格对应一个 Paseo workspace，请先绑定一个 workspace。");
      return;
    }
    setBusy(true);
    setError(null);
    const result = await onSave({ ...draft, updatedAt: new Date().toISOString() });
    setBusy(false);
    if (result.ok) {
      onClose();
    } else {
      setError(result.error ?? "保存失败");
    }
  }

  function confirmDelete() {
    Alert.alert(
      "删除系统卡片",
      "只删除画板中的卡片，不会删除 Paseo workspace、agent 或任何文件。",
      [
        { text: "取消", style: "cancel" },
        {
          text: "删除",
          style: "destructive",
          onPress: () => {
            setBusy(true);
            void onDelete(draft).then((ok) => {
              setBusy(false);
              if (ok) onClose();
              else setError("删除失败，请刷新后重试");
            });
          },
        },
      ],
    );
  }

  function selectWorkspace(workspaceId: string) {
    const workspace = snapshot.workspaces.find((item) => item.id === workspaceId);
    patch({
      workspaceIds: [workspaceId],
      projectId: workspace?.projectId ?? null,
      projectName: workspace?.projectName || "",
      repoPath: workspace?.cwd || "",
      branch: workspace?.branch || "",
    });
  }

  function updateMilestone(id: string, values: Partial<BoardSystem["milestones"][number]>) {
    patch({
      milestones: draft.milestones.map((milestone) =>
        milestone.id === id ? { ...milestone, ...values } : milestone,
      ),
    });
  }

  return (
    <Modal
      title={draft.name || "系统"}
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Content>
        {onFlows && <Pressable accessibilityRole="button" onPress={onFlows} style={{padding:10,backgroundColor:theme.colors.surface2,borderRadius:6}}><Text style={{color:theme.colors.accent}}>打开此系统的 Flow</Text></Pressable>}
        <Field label="名称" theme={theme}>
          <TextInput
            value={draft.name}
            onChangeText={(name) => patch({ name })}
            placeholder="例如：战斗系统"
            placeholderTextColor={theme.colors.foregroundMuted}
            style={inputStyle(theme)}
          />
        </Field>

        <Field label="阶段" theme={theme}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {STAGES.map((stage) => {
              const selected = draft.stage === stage;
              const color = stageColor(theme, stage as Stage);
              return (
                <Pressable
                  key={stage}
                  accessibilityRole="button"
                  accessibilityLabel={`阶段：${STAGE_LABELS[stage as Stage]}`}
                  onPress={() => patch({ stage: stage as Stage })}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: selected ? color : theme.colors.border,
                    backgroundColor: selected ? `${color}22` : theme.colors.surface0,
                  }}
                >
                  <Text style={{ color: selected ? color : theme.colors.foreground, fontSize: 12 }}>
                    {STAGE_LABELS[stage as Stage]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </Field>

        <Field label="优先级" theme={theme}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {PRIORITIES.map((priority) => {
              const selected = draft.priority === priority;
              const color = priorityColor(theme, priority as Priority);
              return (
                <Pressable
                  key={priority}
                  accessibilityRole="button"
                  accessibilityLabel={`优先级：${priority}`}
                  onPress={() => patch({ priority: priority as Priority })}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: selected ? color : theme.colors.border,
                    backgroundColor: selected ? `${color}22` : theme.colors.surface0,
                  }}
                >
                  <Text style={{ color: selected ? color : theme.colors.foreground, fontSize: 12 }}>
                    {priority} · {PRIORITY_LABELS[priority as Priority]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </Field>

        <Field label="进度（完成 / 总数，总数 0 表示未设）" theme={theme}>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <TextInput
              value={String(draft.progressDone)}
              keyboardType="numeric"
              onChangeText={(value) =>
                patch({ progressDone: Math.max(0, Number.parseInt(value, 10) || 0) })
              }
              style={{ ...inputStyle(theme), flex: 1 }}
            />
            <TextInput
              value={String(draft.progressTotal)}
              keyboardType="numeric"
              onChangeText={(value) =>
                patch({ progressTotal: Math.max(0, Number.parseInt(value, 10) || 0) })
              }
              style={{ ...inputStyle(theme), flex: 1 }}
            />
          </View>
        </Field>

        <Field label="下一步" theme={theme}>
          <TextInput
            value={draft.next}
            onChangeText={(next) => patch({ next })}
            placeholder="这一周要推进到什么程度"
            placeholderTextColor={theme.colors.foregroundMuted}
            style={inputStyle(theme)}
          />
        </Field>

        <Field label="阻塞" theme={theme}>
          <TextInput
            value={draft.blocker}
            onChangeText={(blocker) => patch({ blocker })}
            placeholder="外部依赖、缺权限、等验收"
            placeholderTextColor={theme.colors.foregroundMuted}
            style={inputStyle(theme)}
          />
        </Field>

        <Field label="备注" theme={theme}>
          <TextInput
            value={draft.notes}
            onChangeText={(notes) => patch({ notes })}
            multiline
            numberOfLines={3}
            placeholder="设计约束、风险、验收入口"
            placeholderTextColor={theme.colors.foregroundMuted}
            style={{ ...inputStyle(theme), minHeight: 76, textAlignVertical: "top" }}
          />
        </Field>

        <Field label="里程碑" theme={theme}>
          <View style={{ gap: 6 }}>
            {draft.milestones.map((milestone) => (
              <View key={milestone.id} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: milestone.done }}
                  onPress={() => updateMilestone(milestone.id, { done: !milestone.done })}
                  style={{
                    width: 20,
                    height: 20,
                    borderRadius: 5,
                    borderWidth: 1,
                    borderColor: milestone.done ? theme.colors.statusSuccess : theme.colors.border,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: theme.colors.surface0,
                  }}
                >
                  {milestone.done ? (
                    <View
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: 2,
                        backgroundColor: theme.colors.statusSuccess,
                      }}
                    />
                  ) : null}
                </Pressable>
                <TextInput
                  value={milestone.title}
                  onChangeText={(title) => updateMilestone(milestone.id, { title })}
                  placeholder="里程碑"
                  placeholderTextColor={theme.colors.foregroundMuted}
                  style={{ ...inputStyle(theme), flex: 1 }}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="删除里程碑"
                  onPress={() =>
                    patch({
                      milestones: draft.milestones.filter((item) => item.id !== milestone.id),
                    })
                  }
                  style={{ padding: 6 }}
                >
                  <Text style={{ color: theme.colors.statusDanger, fontSize: 14 }}>×</Text>
                </Pressable>
              </View>
            ))}
            <Pressable
              onPress={() =>
                patch({
                  milestones: [
                    ...draft.milestones,
                    { id: `ms-${Date.now().toString(36)}`, title: "", done: false },
                  ],
                })
              }
              style={{ paddingVertical: 6 }}
            >
              <Text style={{ color: theme.colors.accent, fontSize: 12 }}>+ 添加里程碑</Text>
            </Pressable>
          </View>
        </Field>

        <Field label="绑定 Paseo workspace（系统 = workspace）" theme={theme}>
          <ScrollView style={{ maxHeight: 220 }} contentContainerStyle={{ gap: 4 }}>
            {snapshot.workspaces.map((workspace) => {
              const selected = draft.workspaceIds.includes(workspace.id);
              return (
                <Pressable
                  key={workspace.id}
                  onPress={() => selectWorkspace(workspace.id)}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    padding: 8,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: selected ? theme.colors.accent : theme.colors.border,
                    backgroundColor: selected ? `${theme.colors.accent}18` : theme.colors.surface0,
                  }}
                >
                  <View
                    style={{
                      width: 16,
                      height: 16,
                      borderRadius: 4,
                      borderWidth: 1,
                      borderColor: selected ? theme.colors.accent : theme.colors.border,
                      backgroundColor: selected ? theme.colors.accent : "transparent",
                    }}
                  />
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: 12 }}>
                      {workspaceLabel(workspace)}
                    </Text>
                    <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
                      {workspace.projectName} · {workspace.branch || "无分支"}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>
        </Field>

        <Field label="仓库 / 分支覆盖（可选）" theme={theme}>
          <TextInput
            value={draft.repoPath}
            onChangeText={(repoPath) => patch({ repoPath })}
            placeholder="workspace 的 git 路径"
            placeholderTextColor={theme.colors.foregroundMuted}
            style={inputStyle(theme)}
          />
          <TextInput
            value={draft.branch}
            onChangeText={(branch) => patch({ branch })}
            placeholder="分支名"
            placeholderTextColor={theme.colors.foregroundMuted}
            style={{ ...inputStyle(theme), marginTop: 6 }}
          />
        </Field>

        {error ? <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>{error}</Text> : null}

        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => void save()}
            style={{
              paddingHorizontal: 14,
              paddingVertical: 10,
              borderRadius: 9,
              backgroundColor: theme.colors.accent,
              opacity: busy ? 0.6 : 1,
            }}
          >
            <Text style={{ color: theme.colors.accentForeground, fontWeight: "700", fontSize: 13 }}>
              {busy ? "保存中…" : "保存并提交"}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={onClose}
            style={{ paddingHorizontal: 12, paddingVertical: 10 }}
          >
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>取消</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={confirmDelete}
            style={{ paddingHorizontal: 12, paddingVertical: 10 }}
          >
            <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>删除卡片</Text>
          </Pressable>
        </View>
      </Modal.Content>
    </Modal>
  );
}
