import { useState } from "react";
import { Image, Text, View } from "react-native";

// The preview runs outside Paseo, so it stands in for Paseo's ProjectIcon by its rules:
// an uploaded image keeps its own shape; without one, a lettered square rounded a quarter of its size.
const identityColors = ["#7a6aa8", "#3d7ea6", "#388068", "#a4673a", "#b05c80", "#6a70b8", "#368080", "#b06260", "#8f7838", "#5179b0"];
function identityColor(key: string) {
  let hash = 0;
  for (const c of key) hash = (31 * hash + c.charCodeAt(0)) >>> 0;
  return identityColors[hash % identityColors.length];
}

export function PreviewProjectIcon({ name, identity, image, size = 16 }: { name: string; identity: string; image?: string | null; size?: number }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (image && image !== failed) return <Image source={{ uri: image }} resizeMode="cover" accessibilityLabel={name + " 项目图标"}
    onError={() => setFailed(image)} style={{ width: size, height: size }}/>;
  return <View style={{ width: size, height: size, borderRadius: Math.round(size * 0.25), alignItems: "center", justifyContent: "center",
    backgroundColor: identityColor(identity) }}>
    <Text style={{ color: "#fff", fontSize: Math.round(size * 0.55), fontWeight: "600" }}>{Array.from(name.trim())[0]?.toUpperCase()}</Text>
  </View>;
}
