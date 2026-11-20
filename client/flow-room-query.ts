import { queryOptions } from "@tanstack/react-query";
import type { Run } from "../shared/flow";

export function flowRoomQuery(host: string, run: string, read: () => Promise<Run>) {
  return queryOptions({ queryKey: ["flow-room", host, run], queryFn: read, staleTime: 1000, retry: false });
}
