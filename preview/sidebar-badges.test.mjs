import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { defaultDisplay } from "../client/sidebar-display.ts";
import { defaultSidebarStyle } from "../client/sidebar-style.ts";

// Render the same components and SVG imports as the browser preview in the Node test runner.
const previewImports = registerHooks({
  resolve(specifier, context, next) {
    return next(specifier === "react-native" ? "react-native-web" : specifier, context);
  },
  load(url, context, next) {
    if (!url.endsWith(".svg")) return next(url, context);
    return { format: "module", shortCircuit: true,
      source: "export default " + JSON.stringify(readFileSync(new URL(url), "utf8")) };
  },
});
const { SidebarFrame, SidebarGroup, SidebarWorkspace } = await import("../client/sidebar-rows.tsx");
previewImports.deregister();

const groupIcons = { attention: "CircleCheck", running: "CircleDot", needs_input: "CircleAlert", done: "CircleCheck", failed: "CircleX" };

for (const surface0 of ["#181b1a", "#ffffff"]) {
  test("workspace avatar badges and group headings use independent glyphs on " + surface0, () => {
    const Icon = ({ name }) => h("svg", { "data-icon": name });
    const sections = Object.entries(groupIcons).map(([status]) =>
      h(SidebarGroup, { key: status, title: status, count: 1, status },
        h(SidebarWorkspace, { name: "CoCo工作台开发", metadata: { project: "CoCoWorkBench" }, identity: "workbench",
          selected: true, status, expanded: false, expandable: false })));
    const html = renderToStaticMarkup(h(SidebarFrame, {
      colors: { surface0, surface2: "#888888", foregroundMuted: "#999999" },
      Icon, style: defaultSidebarStyle, display: defaultDisplay, hosts: [], projects: [],
    }, sections));
    const { document } = parseHTML(html);
    for (const [status, icon] of Object.entries(groupIcons)) {
      const header = document.querySelector('[aria-label="' + status + '分组"]');
      assert.equal(header.querySelector("svg")?.getAttribute("data-icon"), icon, status + " heading");
      const corner = header.parentElement.querySelector('[data-testid="coco-project-corner"]');
      assert.ok(corner.querySelector('[data-testid="coco-workspace-status-' + status + '"]'), status + " avatar badge");
      if (status === "running") continue;
      assert.equal(corner.querySelector("svg, img"), null, status + " avatar should show a dot");
      const dot = status === "done" ? "coco-idle-dot" : "coco-status-dot";
      assert.ok(corner.querySelector('[data-testid="' + dot + '"]'), status + " dot");
    }
  });
}
