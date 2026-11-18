import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { Icon, Loading, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { Board, BoardSnapshot, BoardSystem, Stage, Turn } from "../../shared/board";
import {
  STAGES,
  STAGE_LABELS,
  boardGetRpc,
  boardImportRpc,
  boardRestoreRpc,
  boardSaveRpc,
  boardSettingsDefinition,
  boardTurnsRpc,
} from "../../shared/board";
import { EdgeLine, MetricChip, SystemCard } from "./components";
import { SystemEditor } from "./detail";
import { repoName, systemAgents } from "./helpers";
import { GitHistoryModal } from "./history";
import { TimelineView } from "./timeline";

function ToolbarButton({
  label,
  icon,
  active = false,
  disabled = false,
  onPress,
  theme,
}: {
  label: string;
  icon: string;
  active?: boolean;
  disabled?: boolean;
  onPress(): void;
  theme: PluginScreenProps["theme"];
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        paddingHorizontal: 9,
        paddingVertical: 6,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: active ? theme.colors.accent : theme.colors.border,
        backgroundColor: active ? `${theme.colors.accent}20` : theme.colors.surface1,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Icon name={icon} size={14} color={active ? theme.colors.accent : theme.colors.foreground} />
      <Text style={{ color: active ? theme.colors.accent : theme.colors.foreground, fontSize: 11 }}>
        {label}
      </Text>
    </Pressable>
  );
}

function MapCanvas({
  systems,
  snapshot,
  theme,
  compact,
  onSelect,
}: {
  systems: BoardSystem[];
  snapshot: BoardSnapshot;
  theme: PluginScreenProps["theme"];
  compact: boolean;
  onSelect(id: string): void;
}) {
  const width = compact ? 760 : 920;
  const cardLeft = 92;
  const cardWidth = width - cardLeft - 18;
  const cardHeight = 112;
  const rowGap = 16;
  const rootHeight = 56;

  let cursor = 20;
  const rootY = cursor;
  cursor += rootHeight + 22;

  const groups = new Map<string, { id: string; name: string; systems: BoardSystem[] }>();
  for (const system of systems) {
    const key = system.projectId ?? "unassigned";
    const group = groups.get(key) ?? {
      id: key,
      name: system.projectName || "未分组",
      systems: [],
    };
    group.systems.push(system);
    groups.set(key, group);
  }

  interface ProjectNode {
    id: string;
    name: string;
    systems: BoardSystem[];
    y: number;
    systemCenters?: number[];
    trunkBottom?: number;
  }
  const projectNodes: ProjectNode[] = [];
  const systemNodes: { system: BoardSystem; y: number }[] = [];
  for (const group of groups.values()) {
    const projectY = cursor;
    const project: ProjectNode = {
      ...group,
      y: projectY,
      systemCenters: [],
      trunkBottom: projectY + 44,
    };
    projectNodes.push(project);
    cursor += 44;
    for (const system of group.systems) {
      systemNodes.push({ system, y: cursor });
      project.systemCenters?.push(cursor + cardHeight / 2);
      cursor += cardHeight + rowGap;
    }
    project.trunkBottom =
      project.systemCenters?.[project.systemCenters.length - 1] ?? projectY + 44;
    cursor += 20;
  }

  const height = cursor + 20;
  const rootCenterX = width / 2;

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 10 }}>
      <ScrollView horizontal contentContainerStyle={{ paddingBottom: 10 }}>
        <View style={{ width, height, position: "relative" }}>
          <View
            style={{
              position: "absolute",
              left: rootCenterX - 120,
              top: rootY,
              width: 240,
              height: rootHeight,
              borderRadius: 14,
              alignItems: "center",
              justifyContent: "center",
              gap: 3,
              backgroundColor: theme.colors.accent,
            }}
          >
            <Text numberOfLines={1} style={{ color: theme.colors.accentForeground, fontSize: 16, fontWeight: "800" }}>
              {snapshot.board.title}
            </Text>
            <Text style={{ color: theme.colors.accentForeground, fontSize: 11, opacity: 0.85 }}>
              {systems.length} 个系统 · 按项目分组
            </Text>
          </View>

          {projectNodes.map((project) => (
            <EdgeLine
              key={`edge-${project.id}`}
              fromX={rootCenterX}
              fromY={rootY + rootHeight}
              toX={140}
              toY={project.y + 18}
              color={theme.colors.border}
            />
          ))}

          {projectNodes.map((project) => (
            <View key={`project-${project.id}`}>
              <View
                style={{
                  position: "absolute",
                  left: 40,
                  top: project.y,
                  width: 200,
                  height: 36,
                  justifyContent: "center",
                  paddingHorizontal: 10,
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  backgroundColor: theme.colors.surface1,
                }}
              >
                <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "700" }}>
                  {project.name}
                </Text>
              </View>
              <View
                style={{
                  position: "absolute",
                  left: 64,
                  top: project.y + 36,
                  width: 1,
                  height: Math.max(0, (project.trunkBottom ?? project.y + 44) - project.y - 36),
                  backgroundColor: theme.colors.border,
                }}
              />
              {(project.systemCenters ?? []).map((center, index) => (
                <View
                  key={`stub-${project.id}-${index}`}
                  style={{
                    position: "absolute",
                    left: 64,
                    top: center,
                    width: cardLeft - 64,
                    height: 1,
                    backgroundColor: theme.colors.border,
                  }}
                />
              ))}
            </View>
          ))}

          {systemNodes.map((entry) => (
            <View
              key={entry.system.id}
              style={{
                position: "absolute",
                left: cardLeft,
                top: entry.y,
                width: cardWidth,
              }}
            >
              <SystemCard
                system={entry.system}
                theme={theme}
                workspaces={snapshot.workspaces}
                agents={snapshot.agents}
                onPress={() => onSelect(entry.system.id)}
                graph
              />
            </View>
          ))}
        </View>
      </ScrollView>
    </ScrollView>
  );
}

function ColumnBoard({
  systems,
  snapshot,
  theme,
  compact,
  onSelect,
}: {
  systems: BoardSystem[];
  snapshot: BoardSnapshot;
  theme: PluginScreenProps["theme"];
  compact: boolean;
  onSelect(id: string): void;
}) {
  const columnWidth = compact ? 250 : 300;
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 10 }}>
      <ScrollView horizontal contentContainerStyle={{ gap: 12, paddingBottom: 12 }}>
        {STAGES.map((stage) => {
          const items = systems.filter((system) => system.stage === stage);
          return (
            <View key={stage} style={{ width: columnWidth, gap: 8 }}>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingHorizontal: 4,
                  paddingBottom: 4,
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "700" }}>
                  {STAGE_LABELS[stage as Stage]}
                </Text>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                  {items.length}
                </Text>
              </View>
              {items.map((system) => (
                <SystemCard
                  key={system.id}
                  system={system}
                  theme={theme}
                  workspaces={snapshot.workspaces}
                  agents={snapshot.agents}
                  onPress={() => onSelect(system.id)}
                />
              ))}
              {items.length === 0 ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, padding: 8 }}>
                  暂无
                </Text>
              ) : null}
            </View>
          );
        })}
      </ScrollView>
    </ScrollView>
  );
}

export function SystemBoardScreen({ theme, layout, host, navigation, params, onFlows }: PluginScreenProps & { onFlows?: (system:BoardSystem)=>void }) {
  const getBoard = useRpc(boardGetRpc);
  const saveBoard = useRpc(boardSaveRpc);
  const importBoards = useRpc(boardImportRpc);
  const restoreBoard = useRpc(boardRestoreRpc);
  const loadTurnsRpc = useRpc(boardTurnsRpc);
  const settingsState = useSettings(boardSettingsDefinition);
  const refreshSeconds =
    settingsState.status === "ready" ? settingsState.values.refreshSeconds : 30;
  const toast = useToast();
  const [snapshot, setSnapshot] = useState<BoardSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"timeline" | "columns">("timeline");
  const [rangeDays, setRangeDays] = useState(7);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(params.system || null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [turns, setTurns] = useState<Record<string, Turn[]> | null>(null);
  const [turnsLoading, setTurnsLoading] = useState(false);
  const [hoveredAgentId, setHoveredAgentId] = useState<string | null>(null);
  const [hoveredTurns, setHoveredTurns] = useState<Turn[] | null>(null);
  const [hoveredLoading, setHoveredLoading] = useState(false);
  const [hoveredError, setHoveredError] = useState<string | null>(null);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const next = await getBoard({});
        setSnapshot(next);
        setError(null);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason));
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [getBoard],
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const timer = setInterval(() => {
      void load(true);
    }, refreshSeconds * 1000);
    return () => clearInterval(timer);
  }, [load, refreshSeconds]);

  const systems = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.board.systems
      .filter((system) => !projectId || system.projectId === projectId)
      .sort((a, b) => a.order - b.order);
  }, [snapshot, projectId]);

  const projectOptions = useMemo(() => {
    if (!snapshot) return [];
    const seen = new Set<string>();
    return snapshot.board.systems
      .filter((system) => {
        if (!system.projectId || seen.has(system.projectId)) return false;
        seen.add(system.projectId);
        return true;
      })
      .map((system) => ({
        id: system.projectId as string,
        name: system.projectName || system.projectId || "未命名项目",
      }));
  }, [snapshot]);

  const metrics = useMemo(() => {
    const agents = snapshot?.agents.filter((agent) => agent.status !== "closed") ?? [];
    return {
      running: agents.filter((agent) => agent.status === "running").length,
      attention: agents.filter((agent) => agent.requiresAttention || agent.status === "error").length,
    };
  }, [snapshot]);

  const selectedSystem = snapshot?.board.systems.find((system) => system.id === selectedId) ?? null;

  async function persistBoard(board: Board, message: string): Promise<{ ok: boolean; error?: string }> {
    if (!snapshot) return { ok: false, error: "画板尚未加载" };
    setBusy(true);
    try {
      const result = await saveBoard({
        board,
        expectedRevision: snapshot.revision,
        message,
      });
      setSnapshot(result.snapshot);
      if (!result.ok) {
        toast.error(result.error ?? "保存失败");
        return { ok: false, error: result.error ?? "保存失败" };
      }
      return { ok: true };
    } catch (reason) {
      const messageText = reason instanceof Error ? reason.message : String(reason);
      toast.error(messageText);
      return { ok: false, error: messageText };
    } finally {
      setBusy(false);
    }
  }

  async function saveSystem(system: BoardSystem): Promise<{ ok: boolean; error?: string }> {
    if (!snapshot) return { ok: false, error: "画板尚未加载" };
    const exists = snapshot.board.systems.some((item) => item.id === system.id);
    const nextSystems = exists
      ? snapshot.board.systems.map((item) => (item.id === system.id ? system : item))
      : [...snapshot.board.systems, system];
    const result = await persistBoard(
      { ...snapshot.board, systems: nextSystems },
      `board: ${exists ? "update" : "add"} ${system.name}`,
    );
    if (result.ok) toast.show("已保存并提交", { variant: "success" });
    return result;
  }

  async function deleteSystem(system: BoardSystem): Promise<boolean> {
    if (!snapshot) return false;
    const result = await persistBoard(
      {
        ...snapshot.board,
        systems: snapshot.board.systems.filter((item) => item.id !== system.id),
        edges: snapshot.board.edges.filter(
          (edge) => edge.from !== system.id && edge.to !== system.id,
        ),
      },
      `board: delete ${system.name}`,
    );
    if (result.ok) toast.show("已删除卡片", { variant: "success" });
    return result.ok;
  }

  async function importFromPaseo() {
    if (!snapshot) return;
    setBusy(true);
    try {
      const result = await importBoards({
        expectedRevision: snapshot.revision,
        projectId,
      });
      setSnapshot(result.snapshot);
      if (result.ok) toast.show("已导入 workspace", { variant: "success" });
      else toast.error(result.error ?? "导入失败");
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  async function doLoadConversationTurns() {
    if (!snapshot) return;
    const agentIds = systems
      .flatMap((system) =>
        systemAgents(system, snapshot.agents)
          .filter(
            (agent) =>
              agent.status === "running" ||
              agent.status === "error" ||
              agent.requiresAttention,
          )
          .map((agent) => agent.id),
      )
      .slice(0, 50);
    if (agentIds.length === 0) {
      toast.error("当前视图没有运行中或需要处理的 agent");
      return;
    }
    setTurnsLoading(true);
    try {
      const result = await loadTurnsRpc({ agentIds, limit: 120 });
      setTurns(result.turns);
      const failed = Object.keys(result.errors).length;
      if (failed > 0) toast.error(`${failed} 个 agent 的轮次读取失败`);
      else toast.show("已加载对话轮次", { variant: "success" });
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setTurnsLoading(false);
    }
  }

  async function showAgentTurns(agentId: string) {
    if (hoveredAgentId === agentId) return;
    setHoveredAgentId(agentId);
    setHoveredError(null);
    const cached = turns?.[agentId];
    if (cached) {
      setHoveredTurns(cached);
      return;
    }
    setHoveredTurns(null);
    setHoveredLoading(true);
    try {
      const result = await loadTurnsRpc({ agentIds: [agentId], limit: 120 });
      const list = result.turns[agentId] ?? [];
      setHoveredTurns(list);
      setTurns((current) => ({ ...(current ?? {}), [agentId]: list }));
      if (result.errors[agentId]) {
        setHoveredError(result.errors[agentId]);
      }
    } catch (reason) {
      setHoveredError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setHoveredLoading(false);
    }
  }

  function clearHoveredAgent() {
    setHoveredAgentId(null);
    setHoveredTurns(null);
    setHoveredError(null);
  }

  async function restore(commit: string): Promise<{ ok: boolean; error?: string }> {
    if (!snapshot) return { ok: false, error: "画板尚未加载" };
    setBusy(true);
    try {
      const result = await restoreBoard({
        commit,
        expectedRevision: snapshot.revision,
      });
      setSnapshot(result.snapshot);
      if (result.ok) {
        toast.show("已恢复到所选版本", { variant: "success" });
        return { ok: true };
      }
      toast.error(result.error ?? "恢复失败");
      return { ok: false, error: result.error ?? "恢复失败" };
    } catch (reason) {
      const messageText = reason instanceof Error ? reason.message : String(reason);
      toast.error(messageText);
      return { ok: false, error: messageText };
    } finally {
      setBusy(false);
    }
  }

  if (loading && !snapshot) return <Loading />;

  if (error && !snapshot) {
    return (
      <View style={{ flex: 1, padding: 20, gap: 10, backgroundColor: theme.colors.surface0 }}>
        <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{error}</Text>
        <ToolbarButton label="重试" icon="RefreshCw" onPress={() => void load()} theme={theme} />
      </View>
    );
  }

  if (!snapshot) return null;

  const git = snapshot.git;
  const compact = layout.compact;

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <View
        style={{
          paddingHorizontal: compact ? 12 : 18,
          paddingTop: compact ? 10 : 16,
          paddingBottom: 10,
          gap: 9,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <View style={{ flex: 1, minWidth: 180 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: compact ? 18 : 22, fontWeight: "800" }}>
              系统画板
            </Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, marginTop: 2 }}>
              {snapshot.board.title} · {systems.length} 个系统 · {host.label}
            </Text>
          </View>
          <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
            <ToolbarButton
              label="节点"
              icon="Workflow"
              active={view === "timeline"}
              onPress={() => setView("timeline")}
              theme={theme}
            />
            <ToolbarButton
              label="阶段"
              icon="Columns3"
              active={view === "columns"}
              onPress={() => setView("columns")}
              theme={theme}
            />
            <ToolbarButton label="版本" icon="GitBranch" onPress={() => setHistoryOpen(true)} theme={theme} />
            <ToolbarButton label="刷新" icon="RefreshCw" onPress={() => void load()} theme={theme} />
            <ToolbarButton
              label="导入"
              icon="Download"
              disabled={busy}
              onPress={() => void importFromPaseo()}
              theme={theme}
            />
          </View>
        </View>

        <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <MetricChip label="运行中" value={metrics.running} color={theme.colors.statusSuccess} theme={theme} />
          <MetricChip label="需要我" value={metrics.attention} color={theme.colors.statusWarning} theme={theme} />
          <MetricChip label="workspace" value={snapshot.workspaces.length} theme={theme} />
          <MetricChip label="agent" value={snapshot.agents.length} theme={theme} />
          {view === "timeline" ? (
            <View style={{ flexDirection: "row", gap: 4, marginLeft: 4 }}>
              {[1, 7, 14, 30].map((days) => {
                const active = rangeDays === days;
                return (
                  <Pressable
                    key={days}
                    accessibilityRole="button"
                    accessibilityLabel={`时间范围 ${days} 天`}
                    onPress={() => setRangeDays(days)}
                    style={{
                      paddingHorizontal: 8,
                      paddingVertical: 4,
                      borderRadius: 999,
                      borderWidth: 1,
                      borderColor: active ? theme.colors.accent : theme.colors.border,
                      backgroundColor: active ? `${theme.colors.accent}20` : theme.colors.surface1,
                    }}
                  >
                    <Text style={{ color: active ? theme.colors.accent : theme.colors.foregroundMuted, fontSize: 10 }}>
                      {days}天
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
        </View>

        <Pressable
          accessibilityRole="button"
          onPress={() => setHistoryOpen(true)}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: 9,
            paddingVertical: 6,
            borderRadius: 8,
            backgroundColor: theme.colors.surface1,
            borderWidth: 1,
            borderColor: git.error ? theme.colors.statusDanger : theme.colors.border,
          }}
        >
          <Icon
            name="GitBranch"
            size={13}
            color={git.error ? theme.colors.statusDanger : theme.colors.foregroundMuted}
          />
          <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
            {repoName(git.repoPath)} · {git.branch ?? "无分支"} · {git.head ?? "无提交"}
            {git.dirty ? " · 未提交" : ""}
          </Text>
          <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foregroundMuted, fontSize: 10 }}>
            {git.lastCommit?.subject ?? git.error ?? "尚无提交"}
          </Text>
        </Pressable>

        <ScrollView horizontal style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6 }}>
          <Pressable
            onPress={() => setProjectId(null)}
            style={{
              paddingHorizontal: 9,
              paddingVertical: 5,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: projectId === null ? theme.colors.accent : theme.colors.border,
              backgroundColor: projectId === null ? `${theme.colors.accent}20` : theme.colors.surface1,
            }}
          >
            <Text style={{ color: projectId === null ? theme.colors.accent : theme.colors.foregroundMuted, fontSize: 11 }}>
              全部
            </Text>
          </Pressable>
          {projectOptions.map((project) => {
            const active = projectId === project.id;
            return (
              <Pressable
                key={project.id}
                onPress={() => setProjectId(active ? null : project.id)}
                style={{
                  paddingHorizontal: 9,
                  paddingVertical: 5,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: active ? theme.colors.accent : theme.colors.border,
                  backgroundColor: active ? `${theme.colors.accent}20` : theme.colors.surface1,
                }}
              >
                <Text style={{ color: active ? theme.colors.accent : theme.colors.foregroundMuted, fontSize: 11 }}>
                  {project.name}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {error ? <Text style={{ color: theme.colors.statusDanger, fontSize: 11 }}>{error}</Text> : null}
      </View>

      {systems.length === 0 ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 12 }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, textAlign: "center" }}>
            还没有系统。系统严格对应 Paseo workspace，从当前 host 导入即可。
          </Text>
          <ToolbarButton label="从 Paseo 导入" icon="Download" onPress={() => void importFromPaseo()} theme={theme} />
        </View>
      ) : view === "timeline" ? (
        <TimelineView
          systems={systems}
          snapshot={snapshot}
          theme={theme}
          compact={compact}
          rangeDays={rangeDays}
          turns={turns}
          turnsLoading={turnsLoading}
          hoveredAgentId={hoveredAgentId}
          hoveredTurns={hoveredTurns}
          hoveredLoading={hoveredLoading}
          hoveredError={hoveredError}
          onLoadTurns={() => void doLoadConversationTurns()}
          onHoverAgent={(agentId) => void showAgentTurns(agentId)}
          onClearHover={clearHoveredAgent}
          onOpenSystem={setSelectedId}
          onOpenAgent={(agentId) => navigation?.openAgent({ agentId })}
        />
      ) : (
        <ColumnBoard systems={systems} snapshot={snapshot} theme={theme} compact={compact} onSelect={setSelectedId} />
      )}

      {selectedSystem ? (
        <SystemEditor
          key={selectedSystem.id}
          system={selectedSystem}
          snapshot={snapshot}
          theme={theme}
          onClose={() => setSelectedId(null)}
          onFlows={onFlows ? () => onFlows(selectedSystem) : undefined}
          onSave={saveSystem}
          onDelete={deleteSystem}
        />
      ) : null}

      <GitHistoryModal
        open={historyOpen}
        snapshot={snapshot}
        theme={theme}
        onClose={() => setHistoryOpen(false)}
        onRestore={restore}
      />
    </View>
  );
}
