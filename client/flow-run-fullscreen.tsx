import { useEffect, useState } from "react";
import { Modal, SafeAreaView, Text, View } from "react-native";
import type { Run } from "../shared/flow";
import { RunGraphEditor } from "./flow-run-editor";
import { Button, Label, Row, type Colors } from "./flow-ui";

type Props = {
  c: Colors; host: string; run: Run; nodeId?: string;
  refresh: () => Promise<unknown>; onClose: () => void;
};

export function FullRunGraph({c, host, run, nodeId, refresh, onClose}: Props) {
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => { if (!dirty) setConfirm(false); }, [dirty]);
  function requestClose() {
    if (saving) return;
    if (dirty) setConfirm(true);
    else onClose();
  }
  return <Modal visible presentationStyle="fullScreen" onRequestClose={requestClose}>
    <SafeAreaView testID="flow-run-fullscreen" style={{flex:1, backgroundColor:c.surface0}}>
      <View style={{paddingHorizontal:12, paddingVertical:6, borderBottomWidth:1, borderColor:c.border,
        flexDirection:"row", alignItems:"center", justifyContent:"space-between", gap:8}}>
        <Text accessibilityRole="header" numberOfLines={1} style={{flexShrink:1, color:c.foreground, fontWeight:"600", fontSize:15}}>
          {run.graph.name} · 运行图
        </Text>
        <Button c={c} title="返回任务" tone="ghost" icon="ChevronLeft" disabled={saving} onPress={requestClose}/>
      </View>
      {confirm&&dirty&&<View style={{paddingHorizontal:12, paddingVertical:8, borderBottomWidth:1, borderColor:c.border}}>
        <Row><Label c={c}>这次编辑还没有应用。</Label>
          <Button c={c} title="继续编辑" disabled={saving} onPress={()=>setConfirm(false)}/>
          <Button c={c} title="放弃并返回" disabled={saving} onPress={onClose}/></Row>
      </View>}
      <RunGraphEditor c={c} host={host} run={run} initialNode={nodeId} onApplied={refresh}
        onDirtyChange={setDirty} onSavingChange={setSaving}/>
    </SafeAreaView>
  </Modal>;
}
