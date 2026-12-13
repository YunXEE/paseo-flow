import { useLayoutEffect, useRef, useState } from "react";
import { Platform, type ScrollView, type View } from "react-native";
import { canWatchVisibility, observeRunVisibility } from "./web";

/** Whether a mounted Flow view is on screen. A retained hidden Paseo tab can keep cached data and pause live updates. */
export function useFlowVisibility<T extends ScrollView | View = View>() {
  const ref = useRef<T>(null);
  const canObserve = canWatchVisibility(Platform.OS);
  const [visible, setVisible] = useState(!canObserve);
  useLayoutEffect(() => {
    if (canObserve && ref.current) return observeRunVisibility(Platform.OS, ref.current, setVisible);
  }, [canObserve]);
  return { ref, visible };
}
