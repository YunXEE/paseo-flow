import type { PluginTheme } from "@getpaseo/plugin";
import { Pressable, Text, View } from "react-native";
import type { AgentDto, BoardSystem, Stage, WorkspaceDto } from "../../shared/board";
import { PRIORITY_LABELS, STAGE_LABELS } from "../../shared/board";
import {
  formatRelative,
  priorityColor,
  progressPercent,
  stageColor,
  systemAgents,
  systemWorkspaces,
  workspaceLabel,
} from "./helpers";

export function StageBadge({ stage, theme }: { stage: Stage; theme: PluginTheme }) {
  const color = stageColor(theme, stage);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 999,
        backgroundColor: `${color}22`,
      }}
    >
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} />
      <Text style={{ color, fontSize: 11, fontWeight: "600" }}>{STAGE_LABELS[stage]}</Text>
    </View>
  );
}

export function PriorityBadge({
  priority,
  theme,
}: {
  priority: BoardSystem["priority"];
  theme: PluginTheme;
}) {
  const color = priorityColor(theme, priority);
  return (
    <View
      style={{
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: `${color}88`,
      }}
    >
      <Text style={{ color, fontSize: 10, fontWeight: "700" }}>{priority}</Text>
    </View>
  );
}

export function ProgressBar({ system, theme }: { system: BoardSystem; theme: PluginTheme }) {
  const percent = progressPercent(system);
  return (
    <View style={{ gap: 4 }}>
      <View
        style={{
          height: 6,
          borderRadius: 3,
          backgroundColor: theme.colors.surface2,
          overflow: "hidden",
        }}
      >
        <View
          style={{
            width: `${percent}%`,
            height: 6,
            borderRadius: 3,
            backgroundColor: progressPercent(system) === 100 ? theme.colors.statusSuccess : theme.colors.accent,
          }}
        />
      </View>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
        {system.progressTotal > 0
          ? `${system.progressDone}/${system.progressTotal} · ${percent}%`
          : "未设里程碑进度"}
      </Text>
    </View>
  );
}

function agentStatusColor(agent: AgentDto, theme: PluginTheme): string {
  if (agent.status === "error") return theme.colors.statusDanger;
  if (agent.requiresAttention) return theme.colors.statusWarning;
  if (agent.status === "running") return theme.colors.statusSuccess;
  if (agent.status === "idle") return theme.colors.accent;
  return theme.colors.foregroundMuted;
}

export function AgentDots({
  agents,
  theme,
}: {
  agents: AgentDto[];
  theme: PluginTheme;
}) {
  if (agents.length === 0) {
    return <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>无 agent</Text>;
  }
  const running = agents.filter((agent) => agent.status === "running").length;
  const attention = agents.filter((agent) => agent.requiresAttention || agent.status === "error").length;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      {agents.slice(0, 6).map((agent) => (
        <View
          key={agent.id}
          style={{
            width: 7,
            height: 7,
            borderRadius: 4,
            backgroundColor: agentStatusColor(agent, theme),
          }}
        />
      ))}
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
        {agents.length} agents
        {running > 0 ? ` · ${running} 运行` : ""}
        {attention > 0 ? ` · ${attention} 需处理` : ""}
      </Text>
    </View>
  );
}

export function SystemCard({
  system,
  theme,
  workspaces,
  agents,
  onPress,
  graph = false,
}: {
  system: BoardSystem;
  theme: PluginTheme;
  workspaces: WorkspaceDto[];
  agents: AgentDto[];
  onPress(): void;
  graph?: boolean;
}) {
  const boundAgents = systemAgents(system, agents);
  const boundWorkspaces = systemWorkspaces(system, workspaces);
  const workspace = boundWorkspaces[0];
  const branch = boundWorkspaces.find((item) => item.branch)?.branch ?? system.branch;
  const dirty = boundWorkspaces.some((item) => item.dirty);
  const lastActivity =
    boundAgents
      .map((agent) => agent.lastUserMessageAt ?? agent.updatedAt)
      .sort()
      .at(-1) ??
    workspace?.lastUserMessageAt ??
    workspace?.activityAt ??
    system.updatedAt;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${system.name}, ${STAGE_LABELS[system.stage]}`}
      onPress={onPress}
      style={({ pressed }) => ({
        width: "100%",
        padding: 10,
        gap: 7,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: pressed ? theme.colors.accent : theme.colors.border,
        backgroundColor: graph ? theme.colors.surface1 : theme.colors.surface1,
        opacity: pressed ? 0.9 : 1,
      })}
    >
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 6 }}>
        <Text
          numberOfLines={2}
          style={{ flex: 1, color: theme.colors.foreground, fontSize: 13, fontWeight: "700" }}
        >
          {system.name}
        </Text>
        <PriorityBadge priority={system.priority} theme={theme} />
      </View>

      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <StageBadge stage={system.stage} theme={theme} />
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
          {PRIORITY_LABELS[system.priority]}
        </Text>
      </View>

      <ProgressBar system={system} theme={theme} />

      {system.next ? (
        <Text numberOfLines={2} style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
          下一步：{system.next}
        </Text>
      ) : null}
      {system.blocker ? (
        <Text numberOfLines={2} style={{ color: theme.colors.statusDanger, fontSize: 11 }}>
          阻塞：{system.blocker}
        </Text>
      ) : null}

      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <AgentDots agents={boundAgents} theme={theme} />
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
          {formatRelative(lastActivity)}
        </Text>
      </View>

      <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
        <View
          style={{
            width: 6,
            height: 6,
            borderRadius: 3,
            backgroundColor: dirty ? theme.colors.statusWarning : theme.colors.statusSuccess,
          }}
        />
        <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
          {workspace
            ? `${workspaceLabel(workspace)} · ${branch || "无分支"}${dirty ? " · 未提交" : ""}`
            : "未绑定 workspace"}
        </Text>
      </View>
    </Pressable>
  );
}

export function EdgeLine({
  fromX,
  fromY,
  toX,
  toY,
  color,
}: {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  color: string;
}) {
  const dx = toX - fromX;
  const dy = toY - fromY;
  const length = Math.sqrt(dx * dx + dy * dy);
  const angle = Math.atan2(dy, dx);
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        left: (fromX + toX) / 2 - length / 2,
        top: (fromY + toY) / 2 - 0.5,
        width: length,
        height: 1,
        backgroundColor: color,
        opacity: 0.45,
        transform: [{ rotate: `${angle}rad` }],
      }}
    />
  );
}

export function MetricChip({
  label,
  value,
  color,
  theme,
}: {
  label: string;
  value: string | number;
  color?: string;
  theme: PluginTheme;
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 7,
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.border,
      }}
    >
      <Text style={{ color: color ?? theme.colors.foreground, fontSize: 12, fontWeight: "700" }}>
        {value}
      </Text>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>{label}</Text>
    </View>
  );
}
