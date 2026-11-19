import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const projectIconRpc = defineRpc({
  name: "sidebar.project-icon",
  input: z.object({ host: z.string().min(1), project: z.string().min(1) }),
  output: z.object({ identity: z.string(), image: z.string().nullable() }),
});
