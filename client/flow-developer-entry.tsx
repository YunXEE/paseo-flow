import type { PluginClientContext } from "@getpaseo/plugin/client";
import { DeveloperSettings } from "./flow-developer";
import { FlowTheme } from "./flow-theme";
import { label } from "./i18n";

/** The 开发者 settings page of a managed Git installation. The release package replaces this module with one that adds nothing. */
export function contributeDeveloper(client: PluginClientContext) {
  client.addSettingsScreen({id:"developer",title:label("developer"),icon:"Code",
    Component:p=><FlowTheme theme={p.theme}><DeveloperSettings key={p.host.id} {...p} client={client}/></FlowTheme>});
}
