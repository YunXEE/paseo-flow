import { useEffect, useRef } from "react";
import { Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useRpc, useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsSection, SettingsSelect, useToast } from "@getpaseo/plugin/client/ui";
import { projectSettings, projectSettingsCatalogRpc, type ProjectPreference } from "../shared/project-mode";
import { useProjectSettingsRevision } from "./project-mode";
import { tr, useLocale, trText } from "./i18n";

const options: readonly { value: ProjectPreference; label: string }[] = [
  { value: "native", label: "Paseo 原生" },
  { value: "coco", label: "Flow + 原生 diff" },
  { value: "categorized", label: "Flow + 分类更改" },
];

export function ProjectSettings({ host, theme }: PluginSurfaceProps) {
  useLocale();
  const settings = useSettings(projectSettings);
  const read = useRpc(projectSettingsCatalogRpc);
  const revision = useProjectSettingsRevision(host.id);
  const catalog = useQuery({
    queryKey: ["coco-project-settings", host.id, revision],
    queryFn: () => read({}),
    placeholderData: previous => previous,
    retry: false,
  });
  const toast = useToast(), writing = useRef(false);
  const c = theme.colors;
  const loadedRevision = settings.status === "ready" ? settings.revision : undefined;
  const { reload, saving } = settings;

  useEffect(() => {
    if (revision && loadedRevision && revision !== loadedRevision && !saving) void reload();
  }, [revision, loadedRevision, saving, reload]);

  async function save(projects: Record<string, ProjectPreference>) {
    if (settings.status !== "ready" || settings.saving || writing.current) return;
    writing.current = true;
    try {
      if (!await settings.save({ projects: { ...settings.values.projects, ...projects } }, settings.revision)) {
        toast.error(tr("项目设置保存失败。已重新读取，请重试。"));
        await settings.reload();
      }
    } finally { writing.current = false; }
  }

  if (settings.status !== "ready" || !catalog.data) {
    const error = settings.status === "error" || settings.status === "invalid" ? trText(settings.error) : trText(catalog.error?.message);
    return <View style={{ padding: 16, gap: 10 }}>
      <Text style={{ color: error ? c.statusDanger : c.foregroundMuted }}>{error || tr("正在读取项目设置…")}</Text>
      {error && <SettingsAction label={tr("项目设置")} actionLabel={tr("重新读取")} onPress={() => { void settings.reload(); void catalog.refetch(); }}/>}
    </View>;
  }

  const projects = settings.values.projects;
  const pending = catalog.data.filter(project => !Object.hasOwn(projects, project.id) && project.legacy !== null);
  const disabled = settings.saving;
  return <View style={{ padding: 16, gap: 14 }}>
    <SettingsSection title={tr("{label} · 项目接入",{label:host.label})}>
      <SettingsCard>
        {pending.length > 0 && <SettingsAction label={tr("{v} 个项目沿用 COCO.json",{v:pending.length})} actionLabel={tr("导入旧设置")}
          disabled={disabled} onPress={() => void save(Object.fromEntries(pending.map(project => [project.id, project.legacy!])))}/>}
        {catalog.data.map(project => {
          const saved = Object.hasOwn(projects, project.id) ? projects[project.id] : undefined;
          const mode = saved ?? project.legacy ?? "native";
          return <SettingsSelect key={project.id} label={project.name} hint={project.root}
            error={saved ? null : project.error} value={mode === "categorized" && !project.git ? "coco" : mode}
            options={(project.git ? options : options.slice(0, 2)).map(option => ({ ...option, label: tr(option.label) }))} disabled={disabled}
            onValueChange={choice => void save({ [project.id]: choice })}/>;
        })}
        {!catalog.data.length && <Text style={{ color: c.foregroundMuted, padding: 12 }}>{tr("此主机暂无 Paseo 项目。")}</Text>}
      </SettingsCard>
    </SettingsSection>
  </View>;
}
