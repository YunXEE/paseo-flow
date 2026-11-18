import { createElement } from "react";
import { Text } from "react-native";
import { useFileText, type PluginFilePanelProps } from "@getpaseo/plugin/client";

// The workspace may live on another machine. Paseo reads the file through its authenticated file handle.
export function SidebarPreviewPanel({ file, theme, layout }: PluginFilePanelProps) {
  const page = useFileText(file);
  if (layout.platform !== "web" || page.status !== "ready") return <Text style={{ color: theme.colors.foregroundMuted }}>
    {page.status === "error" ? page.error.message : layout.platform === "web" ? "正在读取调样页…" : "可在桌面或网页版打开调样页。"}
  </Text>;
  const policy = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'";
  const html = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}">${page.text}`;
  return createElement("iframe", { title:"侧栏调样", sandbox:"allow-scripts", referrerPolicy:"no-referrer",
    srcDoc:html, style:{ flex:1, width:"100%", minHeight:0, border:0 } });
}
