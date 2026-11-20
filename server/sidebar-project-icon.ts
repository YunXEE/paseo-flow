import { withHostReadClient } from "./host-read-client";

export function sidebarProjectIcon(host: string, project: string) {
  return withHostReadClient(host, async client => {
    const record = (await client.listProjects()).projects.find(p => p.projectId === project);
    if (!record) throw Error("Paseo 找不到这个项目");
    const result = client.getLastServerInfoMessage()?.features?.projectCustomIcon
      ? await client.getProjectIcon(project)
      : await client.requestProjectIcon(record.projectRootPath);
    if (result.error) throw Error(result.error);
    return {
      identity: record.projectKey || JSON.stringify([host, project]),
      image: result.icon ? "data:" + result.icon.mimeType + ";base64," + result.icon.data : null,
    };
  });
}
