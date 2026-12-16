import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { drawingEntries, type Run } from "../shared/flow";
import { deliveredOutputs } from "../shared/flow-topology";
import { nodeHeight, nodeWidth, routedLinks, routeSignature, toScreen } from "./flow-geometry";
import { FlowSurface } from "./flow-surface";
import { nodeStatusLabel, type Colors } from "./flow-ui";
import { tr } from "./i18n";

// Leave room for successors, but keep the selected node inside a narrow Explorer.
const zoom = .9, anchor = {x:.25, y:.5};
const height = 200;

/** A fixed window on the run graph around the selected node. Other nodes dim; pressing one selects it. */
export function RunCrop({c, run, nodeId, select}: {c: Colors; run: Run; nodeId: string; select: (id: string) => void}) {
  const graph = run.graph, [width, setWidth] = useState(0);
  const routeKey = routeSignature(graph.nodes);
  const routes = useMemo(() => routedLinks(graph.nodes), [routeKey]);
  const delivered = useMemo(() => deliveredOutputs(run), [run]);
  const node = graph.nodes.find(candidate => candidate.id === nodeId);
  const size = {width, height};
  const centerX = Math.min(width / 2, Math.max(width * anchor.x, nodeWidth * zoom / 2 + 16));
  const camera = node ? {zoom, x:centerX - (node.x + nodeWidth / 2) * zoom, y:height * anchor.y - (node.y + nodeHeight(node) / 2) * zoom}
    : {zoom, x:0, y:0};
  return <View style={{paddingTop:8, paddingHorizontal:16, paddingBottom:12}}>
    <View testID="flow-run-crop" onLayout={event => {const next = Math.round(event.nativeEvent.layout.width); setWidth(old => old === next ? old : next);}}
      style={{height, borderRadius:8, borderWidth:1, borderColor:c.border, overflow:"hidden", backgroundColor:c.surface1}}>
      {width > 0 && <>
        <FlowSurface c={c} size={size} nodes={graph.nodes} routes={routes} camera={camera} selection={{node:nodeId}} entry={drawingEntries(graph)}
          preview={null} target={null} states={run.states} delivered={delivered} canAppend={false} focus={node?.id}/>
        {graph.nodes.map(candidate => {
          const p = toScreen(candidate, camera), w = nodeWidth * zoom, h = nodeHeight(candidate) * zoom;
          if (p.x + w < 0 || p.y + h < 0 || p.x > width || p.y > height) return null;
          return <Pressable key={candidate.id} accessibilityRole="button" accessibilityLabel={tr("查看节点 {name}",{name:candidate.name})}
            accessibilityHint={nodeStatusLabel(run.states[candidate.id], candidate.kind)} accessibilityState={{selected:candidate.id === nodeId}}
            onPress={() => select(candidate.id)} style={{position:"absolute", left:p.x, top:p.y, width:w, height:h}}/>;
        })}
      </>}
    </View>
  </View>;
}
