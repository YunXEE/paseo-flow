import type { PluginTheme } from "@getpaseo/plugin";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import type { AgentDto, BoardSnapshot, BoardSystem, Turn, WorkspaceDto } from "../../shared/board";
import { PriorityBadge, StageBadge } from "./components";
import { formatRelative, stageColor, systemAgents, systemWorkspaces } from "./helpers";

const DAY = 86_400_000;
const TICK_COUNT = 6;
const HEADER_HEIGHT = 42;
const NODE_HEIGHT = 48;
const NODE_ROW = 62;
const NODE_WIDTH = 168;

interface Lane {
  system: BoardSystem;
  agents: AgentDto[];
  workspace: WorkspaceDto | null;
}

interface NodeLayout {
  agent: AgentDto;
  left: number;
  top: number;
  color: string;
  end: number;
}

function timeToX(time: number, start: number, end: number, width: number): number {
  if (end <= start) return 0;
  return Math.max(0, Math.min(width, ((time - start) / (end - start)) * width));
}

function formatTick(time: number, spanMs: number): string {
  const date = new Date(time);
  if (spanMs <= 36 * 60 * 60 * 1000) {
    return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  }
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

function formatTurnTime(value: string): string {
  const date = new Date(value);
  return `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, "0")}:${String(
    date.getMinutes(),
  ).padStart(2, "0")}`;
}

function agentColor(agent: AgentDto, theme: PluginTheme): string {
  if (agent.status === "error") return theme.colors.statusDanger;
  if (agent.requiresAttention) return theme.colors.statusWarning;
  if (agent.status === "running") return theme.colors.statusSuccess;
  if (agent.status === "idle") return theme.colors.accent;
  return theme.colors.foregroundMuted;
}

function agentEnd(agent: AgentDto): number {
  const created = new Date(agent.createdAt).getTime();
  const lastUser = agent.lastUserMessageAt
    ? new Date(agent.lastUserMessageAt).getTime()
    : null;
  const updated = new Date(agent.updatedAt).getTime();
  return agent.status === "running"
    ? Math.max(updated, lastUser ?? 0)
    : (lastUser ?? created);
}

function Wire({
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
  const bend = Math.max(24, Math.abs(toX - fromX) * 0.45);
  const c1x = fromX + bend;
  const c1y = fromY;
  const c2x = toX - bend;
  const c2y = toY;
  const segments = 16;
  let previousX = fromX;
  let previousY = fromY;
  return (
    <>
      {Array.from({ length: segments }, (_, index) => {
        const t = (index + 1) / segments;
        const inverse = 1 - t;
        const x =
          inverse * inverse * inverse * fromX +
          3 * inverse * inverse * t * c1x +
          3 * inverse * t * t * c2x +
          t * t * t * toX;
        const y =
          inverse * inverse * inverse * fromY +
          3 * inverse * inverse * t * c1y +
          3 * inverse * t * t * c2y +
          t * t * t * toY;
        const dx = x - previousX;
        const dy = y - previousY;
        const length = Math.sqrt(dx * dx + dy * dy);
        const angle = Math.atan2(dy, dx);
        const segment = (
          <View
            key={index}
            pointerEvents="none"
            style={{
              position: "absolute",
              left: (previousX + x) / 2 - length / 2,
              top: (previousY + y) / 2 - 0.75,
              width: length,
              height: 1.5,
              backgroundColor: color,
              opacity: 0.62,
              transform: [{ rotate: `${angle}rad` }],
            }}
          />
        );
        previousX = x;
        previousY = y;
        return segment;
      })}
    </>
  );
}

function NodeCard({
  node,
  theme,
  turns,
  onHover,
  onOpen,
}: {
  node: NodeLayout;
  theme: PluginTheme;
  turns?: Turn[];
  onHover(): void;
  onOpen(): void;
}) {
  const { agent } = node;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${agent.title || agent.provider}，${agent.status}`}
      onHoverIn={onHover}
      onPress={onOpen}
      style={{
        position: "absolute",
        left: node.left,
        top: node.top,
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        borderRadius: 7,
        borderWidth: 1,
        borderColor: `${node.color}bb`,
        backgroundColor: theme.colors.surface1,
        overflow: "visible",
      }}
    >
      <View
        pointerEvents="none"
        style={{
          height: 4,
          borderTopLeftRadius: 6,
          borderTopRightRadius: 6,
          backgroundColor: node.color,
        }}
      />
      <View style={{ flex: 1, paddingHorizontal: 7, paddingVertical: 5, gap: 2 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <View
            style={{
              width: 5,
              height: 5,
              borderRadius: 3,
              backgroundColor: node.color,
            }}
          />
          <Text
            numberOfLines={1}
            style={{
              flex: 1,
              color: theme.colors.foreground,
              fontSize: 10,
              fontWeight: "700",
            }}
          >
            {agent.title || agent.provider}
          </Text>
        </View>
        <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 8 }}>
          {agent.provider}
          {agent.model ? ` · ${agent.model}` : ""}
          {turns && turns.length > 0 ? ` · ${turns.length} 轮` : ""}
        </Text>
        <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 8 }}>
          {agent.status} · {formatRelative(new Date(node.end).toISOString())}
        </Text>
      </View>
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          left: -4,
          top: NODE_HEIGHT / 2 - 3,
          width: 6,
          height: 6,
          borderRadius: 3,
          borderWidth: 1,
          borderColor: node.color,
          backgroundColor: theme.colors.surface0,
        }}
      />
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          right: -4,
          top: NODE_HEIGHT / 2 - 3,
          width: 6,
          height: 6,
          borderRadius: 3,
          borderWidth: 1,
          borderColor: node.color,
          backgroundColor: theme.colors.surface0,
        }}
      />
    </Pressable>
  );
}

function TurnInspector({
  agent,
  turns,
  loading,
  error,
  theme,
  onClose,
  onOpen,
}: {
  agent: AgentDto;
  turns: Turn[] | null;
  loading: boolean;
  error: string | null;
  theme: PluginTheme;
  onClose(): void;
  onOpen(): void;
}) {
  return (
    <View
      style={{
        borderWidth: 1,
        borderColor: theme.colors.accent,
        borderRadius: 8,
        backgroundColor: theme.colors.surface1,
        padding: 8,
        gap: 6,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foreground, fontSize: 12, fontWeight: "700" }}>
          {agent.title || agent.provider}
        </Text>
        <Text style={{ color: agentColor(agent, theme), fontSize: 9 }}>{agent.status}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="关闭轮次面板" onPress={onClose}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 14 }}>×</Text>
        </Pressable>
      </View>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 9 }}>
        {agent.provider}
        {agent.model ? ` · ${agent.model}` : ""} · {formatRelative(agent.lastUserMessageAt ?? agent.updatedAt)}
      </Text>
      {loading ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>读取对话轮次…</Text>
      ) : error ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: 10 }}>{error}</Text>
      ) : turns && turns.length > 0 ? (
        <ScrollView style={{ maxHeight: 150 }} contentContainerStyle={{ gap: 4 }}>
          {turns.map((turn, index) => (
            <View key={`${turn.at}-${index}`} style={{ flexDirection: "row", gap: 6 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 9, width: 74 }}>
                {formatTurnTime(turn.at)}
              </Text>
              <Text
                style={{
                  color: turn.role === "user" ? theme.colors.foreground : theme.colors.accent,
                  fontSize: 9,
                  width: 24,
                }}
              >
                {turn.role === "user" ? "你" : "助手"}
              </Text>
              <Text numberOfLines={2} style={{ flex: 1, color: theme.colors.foregroundMuted, fontSize: 9 }}>
                {turn.preview || "（空消息）"}
              </Text>
            </View>
          ))}
        </ScrollView>
      ) : (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>没有可读取的对话轮次。</Text>
      )}
      <Pressable accessibilityRole="button" onPress={onOpen} style={{ alignSelf: "flex-start" }}>
        <Text style={{ color: theme.colors.accent, fontSize: 10 }}>打开 agent</Text>
      </Pressable>
    </View>
  );
}

export function TimelineView({
  systems,
  snapshot,
  theme,
  compact,
  rangeDays,
  turns,
  turnsLoading,
  hoveredAgentId,
  hoveredTurns,
  hoveredLoading,
  hoveredError,
  onLoadTurns,
  onHoverAgent,
  onClearHover,
  onOpenSystem,
  onOpenAgent,
}: {
  systems: BoardSystem[];
  snapshot: BoardSnapshot;
  theme: PluginTheme;
  compact: boolean;
  rangeDays: number;
  turns: Record<string, Turn[]> | null;
  turnsLoading: boolean;
  hoveredAgentId: string | null;
  hoveredTurns: Turn[] | null;
  hoveredLoading: boolean;
  hoveredError: string | null;
  onLoadTurns(): void;
  onHoverAgent(id: string): void;
  onClearHover(): void;
  onOpenSystem(id: string): void;
  onOpenAgent(id: string): void;
}) {
  const now = Date.now();
  const start = now - rangeDays * DAY;
  const end = now;
  const leftWidth = compact ? 200 : 240;
  const timelineWidth = compact ? 640 : 980;
  const totalWidth = leftWidth + timelineWidth;

  const lanes: Lane[] = systems.map((system) => ({
    system,
    workspace: systemWorkspaces(system, snapshot.workspaces)[0] ?? null,
    agents: systemAgents(system, snapshot.agents)
      .filter((agent) => {
        const activity = agent.lastUserMessageAt
          ? new Date(agent.lastUserMessageAt).getTime()
          : new Date(agent.createdAt).getTime();
        return (
          activity >= start ||
          agent.status === "running" ||
          agent.status === "error" ||
          agent.requiresAttention
        );
      })
      .sort((a, b) => agentEnd(a) - agentEnd(b)),
  }));

  const laneAgents = lanes.flatMap((lane) => lane.agents);
  const activityPoints = laneAgents.map((agent) => agentEnd(agent));
  const observedStart = activityPoints.length > 0 ? Math.min(...activityPoints) : start;
  const observedEnd =
    activityPoints.length > 0 ? Math.max(...activityPoints, now) : end;
  const observedSpan = Math.max(observedEnd - observedStart, 60 * 60 * 1000);
  const axisStart = Math.max(start, observedStart - observedSpan * 0.04);
  const axisEnd = Math.max(now, observedEnd);
  const axisSpan = Math.max(axisEnd - axisStart, 60 * 60 * 1000);
  const ticks = Array.from({ length: TICK_COUNT + 1 }, (_, index) => {
    const time = axisStart + ((axisEnd - axisStart) * index) / TICK_COUNT;
    return { time, x: timeToX(time, axisStart, axisEnd, timelineWidth) };
  });

  const hoveredAgent = snapshot.agents.find((agent) => agent.id === hoveredAgentId) ?? null;

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 8 }}>
      <ScrollView horizontal contentContainerStyle={{ paddingBottom: 10 }}>
        <View style={{ width: totalWidth }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingBottom: 6 }}>
            <Text style={{ flex: 1, color: theme.colors.foregroundMuted, fontSize: 10 }}>
              {turns ? "已加载运行中轮次：节点内显示轮次数" : "Blender 风格节点：一个 agent 一个卡片，悬停查看轮次"}
            </Text>
            <Pressable
              accessibilityRole="button"
              disabled={turnsLoading}
              onPress={onLoadTurns}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: turns ? theme.colors.statusSuccess : theme.colors.border,
                opacity: turnsLoading ? 0.5 : 1,
              }}
            >
              <Text style={{ color: turns ? theme.colors.statusSuccess : theme.colors.accent, fontSize: 10 }}>
                {turnsLoading ? "加载中…" : turns ? "重新加载轮次" : "加载运行中轮次"}
              </Text>
            </Pressable>
          </View>

          {hoveredAgent ? (
            <View style={{ paddingBottom: 8 }}>
              <TurnInspector
                agent={hoveredAgent}
                turns={hoveredTurns}
                loading={hoveredLoading}
                error={hoveredError}
                theme={theme}
                onClose={onClearHover}
                onOpen={() => onOpenAgent(hoveredAgent.id)}
              />
            </View>
          ) : null}

          <View
            style={{
              flexDirection: "row",
              height: 28,
              borderBottomWidth: 1,
              borderBottomColor: theme.colors.border,
            }}
          >
            <View style={{ width: leftWidth, justifyContent: "center", paddingHorizontal: 6 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 9, fontWeight: "600" }}>
                系统 / Agent
              </Text>
            </View>
            <View style={{ width: timelineWidth, position: "relative" }}>
              {ticks.map((tick, index) => (
                <Text
                  key={index}
                  style={{
                    position: "absolute",
                    left: Math.max(0, Math.min(timelineWidth - 44, tick.x - 22)),
                    width: 44,
                    textAlign: "center",
                    color: theme.colors.foregroundMuted,
                    fontSize: 9,
                  }}
                >
                  {formatTick(tick.time, axisSpan)}
                </Text>
              ))}
            </View>
          </View>

          {lanes.map((lane, laneIndex) => {
            const laneHeight =
              HEADER_HEIGHT + Math.max(1, lane.agents.length) * NODE_ROW + 8;
            const lastActivity =
              lane.agents
                .map((agent) => agent.lastUserMessageAt ?? agent.updatedAt)
                .sort()
                .at(-1) ??
              lane.workspace?.lastUserMessageAt ??
              lane.workspace?.activityAt ??
              lane.system.updatedAt;

            const layouts: NodeLayout[] = lane.agents.map((agent, index) => {
              const activity = agentEnd(agent);
              const left = Math.min(
                timelineWidth - NODE_WIDTH,
                Math.max(0, timeToX(Math.max(axisStart, activity), axisStart, axisEnd, timelineWidth)),
              );
              return {
                agent,
                left,
                top: HEADER_HEIGHT + index * NODE_ROW + (NODE_ROW - NODE_HEIGHT) / 2,
                color: agentColor(agent, theme),
                end: activity,
              };
            });

            return (
              <View
                key={lane.system.id}
                style={{
                  flexDirection: "row",
                  borderBottomWidth: 1,
                  borderBottomColor: theme.colors.border,
                  backgroundColor:
                    laneIndex % 2 === 0 ? theme.colors.surface0 : theme.colors.surface1,
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${lane.system.name}，${lane.system.stage}`}
                  onPress={() => onOpenSystem(lane.system.id)}
                  style={{
                    width: leftWidth,
                    height: laneHeight,
                    paddingHorizontal: 8,
                    paddingTop: 7,
                    gap: 4,
                    borderRightWidth: 1,
                    borderRightColor: theme.colors.border,
                    backgroundColor: theme.colors.surface1,
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                    <View
                      style={{
                        width: 5,
                        height: 18,
                        borderRadius: 3,
                        backgroundColor: stageColor(theme, lane.system.stage),
                      }}
                    />
                    <Text
                      numberOfLines={1}
                      style={{ flex: 1, color: theme.colors.foreground, fontSize: 12, fontWeight: "700" }}
                    >
                      {lane.system.name}
                    </Text>
                  </View>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                    <StageBadge stage={lane.system.stage} theme={theme} />
                    <PriorityBadge priority={lane.system.priority} theme={theme} />
                  </View>
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 9 }}>
                    {lane.agents.length} agents · {formatRelative(lastActivity)}
                  </Text>
                </Pressable>

                <View
                  style={{
                    width: timelineWidth,
                    height: laneHeight,
                    position: "relative",
                    backgroundColor: theme.colors.surface0,
                  }}
                >
                  {ticks.map((tick, index) => (
                    <View
                      key={`v-${index}`}
                      pointerEvents="none"
                      style={{
                        position: "absolute",
                        left: tick.x,
                        top: 0,
                        width: 1,
                        height: laneHeight,
                        backgroundColor: theme.colors.border,
                        opacity: 0.32,
                      }}
                    />
                  ))}
                  {[0, 1, 2, 3].map((row) => (
                    <View
                      key={`h-${row}`}
                      pointerEvents="none"
                      style={{
                        position: "absolute",
                        left: 0,
                        top: (laneHeight * row) / 4,
                        width: timelineWidth,
                        height: 1,
                        backgroundColor: theme.colors.border,
                        opacity: 0.18,
                      }}
                    />
                  ))}
                  {layouts.slice(1).map((node, index) => {
                    const previous = layouts[index];
                    return (
                      <Wire
                        key={`wire-${node.agent.id}`}
                        fromX={previous.left + NODE_WIDTH}
                        fromY={previous.top + NODE_HEIGHT / 2}
                        toX={node.left}
                        toY={node.top + NODE_HEIGHT / 2}
                        color={theme.colors.accent}
                      />
                    );
                  })}
                  {layouts.map((node) => (
                    <NodeCard
                      key={node.agent.id}
                      node={node}
                      theme={theme}
                      turns={turns?.[node.agent.id]}
                      onHover={() => onHoverAgent(node.agent.id)}
                      onOpen={() => onOpenAgent(node.agent.id)}
                    />
                  ))}
                  {lane.agents.length === 0 ? (
                    <Text
                      style={{
                        position: "absolute",
                        left: 8,
                        top: 18,
                        color: theme.colors.foregroundMuted,
                        fontSize: 10,
                      }}
                    >
                      这段时间没有 agent 活动
                    </Text>
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
      </ScrollView>
    </ScrollView>
  );
}
