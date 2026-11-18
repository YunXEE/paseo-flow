import { z } from "zod";

export const sidebarStyleSchema = z.strictObject({
  fontSize: z.number().int().min(11).max(18).default(14),
  padding: z.number().int().min(4).max(16).default(8),
  indent: z.number().int().min(12).max(36).default(22),
  radius: z.number().int().min(0).max(16).default(8),
  accent: z.string().regex(/^#[0-9a-f]{6}$/i).nullable().default(null),
});
export type SidebarStyle = z.infer<typeof sidebarStyleSchema>;
export const defaultSidebarStyle = sidebarStyleSchema.parse({});
