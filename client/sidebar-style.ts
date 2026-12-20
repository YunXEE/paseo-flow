import { z } from "zod";

export const sidebarStyleSchema = z.strictObject({
  fontSize: z.number().int().min(11).max(18).default(14),
  padding: z.number().int().min(4).max(16).default(4),
  radius: z.number().int().min(0).max(16).default(8),
  accent: z.string().regex(/^#[0-9a-f]{6}$/i).nullable().default(null),
});
export type SidebarStyle = z.infer<typeof sidebarStyleSchema>;
export const defaultSidebarStyle = sidebarStyleSchema.parse({});

export const sidebarStyleControls = [
  { key: "fontSize", name: "字号", min: 11, max: 18 },
  { key: "padding", name: "行内留白", min: 4, max: 16 },
  { key: "radius", name: "圆角", min: 0, max: 16 },
] as const;

// Read older device saves and pasted JSON, but never render or persist the removed indent.
const savedStyleSchema=sidebarStyleSchema.extend({indent:z.number().int().min(12).max(36).optional()});

// Version 1 also saved the untouched preview as a full document. Carry actual customizations forward.
export function migrateSidebarStyle(values: unknown, fromVersion = 1): SidebarStyle {
  const {indent,...s} = savedStyleSchema.parse(values);
  if (fromVersion === 1 && s.fontSize === 14 && s.padding === 8 && indent === 22 && s.radius === 8 && s.accent === null) return defaultSidebarStyle;
  return fromVersion === 2 && s.radius === 16 ? { ...s, radius: defaultSidebarStyle.radius } : s;
}
