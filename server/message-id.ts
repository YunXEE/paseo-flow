import { createHash } from "node:crypto";

/** The same key always gives the same UUID, so Paseo recognizes a request Flow repeats. */
export function messageId(key: string) {
  const h=createHash("sha256").update(key).digest("hex");
  return [h.slice(0,8),h.slice(8,12),"4"+h.slice(13,16),"8"+h.slice(17,20),h.slice(20,32)].join("-");
}
