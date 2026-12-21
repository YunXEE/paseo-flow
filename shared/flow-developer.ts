import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const empty=z.object({}).strict();
const revision=z.string().regex(/^[a-f0-9]{40}$/);
const target=z.object({branch:z.string().regex(/^dev\/\d+\.\d+\.\d+$/),revision}).strict();
export type DevTarget=z.infer<typeof target>;
const status=z.object({
  host:z.string(), version:z.string(), revision:revision.optional(),
  updating:revision.optional(), failed:revision.optional(),
});
export type DevStatus=z.infer<typeof status>;

export const devStatusRpc=defineRpc({name:"flow.dev-status",input:empty,output:status});
export const devLatestRpc=defineRpc({name:"flow.dev-latest",input:empty,output:target});
export const devUpdateRpc=defineRpc({name:"flow.dev-update",input:target,output:z.enum(["current","queued"])});
