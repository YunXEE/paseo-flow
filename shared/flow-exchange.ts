import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import { canPreview, previewMime } from "./flow-media";
import { receiptSchema } from "./flow";

const host=z.string().min(1).max(160);
const id=z.string().min(1).max(120).regex(/^[a-zA-Z0-9_-]+$/);
const positive=z.number().int().positive(), offset=z.number().int().nonnegative();
const hash=z.string().regex(/^[0-9a-f]{64}$/);
export const materialRef=z.string().regex(/^fm1\.[A-Za-z0-9_-]{1,4096}$/);
export const materialFilter=z.object({
  node:id.optional(),visit:positive.optional(),round:positive.optional(),itemId:z.string().min(1).max(160).optional(),
}).strict();
export const deliveryQuery=materialFilter.extend({host:host.optional(),run:id.optional()});
export const searchQuery=deliveryQuery.extend({
  keyword:z.string().trim().min(1).max(500),scope:z.enum(["inputs","history"]).optional(),
});
export const fileSelection=z.object({
  startLine:positive.optional(),endLine:positive.optional(),
  jsonField:z.string().min(1).max(1024).optional(),
}).strict();
export const readFileQuery=fileSelection.extend({
  fileRef:z.union([hash,materialRef]),visit:positive.optional(),
});
export type DeliveryQuery=z.infer<typeof deliveryQuery>;
export type SearchQuery=z.infer<typeof searchQuery>;
export type ReadFileQuery=z.infer<typeof readFileQuery>;
export type FileSelection=z.infer<typeof fileSelection>;

const identity={host,run:id,node:id,visit:positive,round:positive.optional()};
const materialFile=z.object({
  fileRef:materialRef,sha256:hash,bytes:offset,name:z.string(),mime:z.string().optional(),
}).strict();
export type MaterialFile=z.infer<typeof materialFile>;

// Reuse the existing attachment formats only. Remote markup is shown as text.
export function inlinePreview(file:MaterialFile) {
  if (!file.bytes || !file.mime || !canPreview(file.name,file.bytes) || previewMime(file.name)!==file.mime) return;
  return file.mime.startsWith("text/") ? "text/plain" : file.mime;
}
export const materialSchema=z.object({
  ...identity,name:z.string(),summary:z.string(),at:z.string(),requirementsVersion:positive,acceptedAt:z.string().optional(),
  items:z.array(z.object({itemId:id,name:z.string(),kind:z.string(),receipt:receiptSchema,
    file:materialFile.optional(),unavailable:z.string().optional()}).strict()),
  attachments:z.array(materialFile.extend({itemId:z.string()})),commits:z.array(z.string()),
}).strict();
export type Material=z.infer<typeof materialSchema>;
const matchSchema=z.object({
  ...identity,field:z.string(),itemId:z.string().optional(),fileRef:materialRef.optional(),
  line:positive,column:positive,snippet:z.string(),
}).strict();
export type MaterialMatch=z.infer<typeof matchSchema>;
export const searchResultSchema=z.object({
  matches:z.array(matchSchema),unavailable:z.array(z.object({...identity,itemId:z.string(),reason:z.string()})),truncated:z.boolean(),
});
export type SearchResult=z.infer<typeof searchResultSchema>;

export const packageLabel=z.object({host,run:id,name:z.string(),started:z.string(),home:host.optional()}).strict();
export type PackageLabel=z.infer<typeof packageLabel>;
// This is an operator-only channel. Tokens never appear on a Run, in a user-facing catalog or in an Agent tool.
export const grantSchema=packageLabel.extend({to:host,token:z.string().uuid()});
export type Grant=z.infer<typeof grantSchema>;
export const publicationSchema=z.object({host,to:host,generation:offset,grants:z.array(grantSchema)}).strict();
export type Publication=z.infer<typeof publicationSchema>;
const operation=z.discriminatedUnion("type",[
  z.object({type:z.literal("manifest"),filter:materialFilter}).strict(),
  z.object({type:z.literal("search"),filter:materialFilter,keyword:searchQuery.shape.keyword}).strict(),
  z.object({type:z.literal("chunk"),fileRef:materialRef,offset}).strict(),
]);
export type Operation=z.infer<typeof operation>;
export const envelopeSchema=z.object({
  id:z.string().uuid(),from:host,to:host,run:id,token:z.string().uuid(),op:operation,
}).strict();
export type Envelope=z.infer<typeof envelopeSchema>;
export const resultSchema=z.discriminatedUnion("type",[
  z.object({type:z.literal("manifest"),records:z.array(materialSchema)}).strict(),
  searchResultSchema.extend({type:z.literal("search")}).strict(),
  z.object({type:z.literal("chunk"),fileRef:materialRef,offset,chunk:z.string().max(262144),total:offset}).strict(),
  z.object({type:z.literal("error"),reason:z.enum(["denied","unavailable","invalid"])}).strict(),
]);
export type ExchangeResult=z.infer<typeof resultSchema>;
const answer=z.object({id:z.string().uuid(),from:host,to:host,result:resultSchema}).strict();
export type Answer=z.infer<typeof answer>;

export const exchangeEvents=defineSubscription({name:"flow.exchange-events",input:z.object({}),event:z.object({publish:z.boolean()})});
export const exchangePublish=defineRpc({name:"flow.exchange-publish",input:z.object({to:host}).strict(),output:publicationSchema});
export const exchangeImport=defineRpc({name:"flow.exchange-import",input:publicationSchema,output:z.boolean()});
export const exchangeRequests=defineRpc({name:"flow.exchange-requests",input:z.object({peers:z.array(host)}).strict(),output:z.array(envelopeSchema)});
export const exchangeServe=defineRpc({name:"flow.exchange-serve",input:envelopeSchema,output:answer});
export const exchangeAnswer=defineRpc({name:"flow.exchange-answer",input:answer,output:z.boolean()});

export const shareDelivery=defineRpc({name:"flow.share-delivery",input:z.object({run:id,to:host,enabled:z.boolean()}).strict(),output:z.boolean()});
export const sharedDeliveries=defineRpc({name:"flow.shared-deliveries",input:z.object({}),output:z.object({
  incoming:z.array(packageLabel.extend({connected:z.boolean()})),outgoing:z.array(z.object({run:id,to:host})),
})});
export const browseDeliveries=defineRpc({name:"flow.browse-deliveries",input:z.object({host,run:id,keyword:searchQuery.shape.keyword.optional()}).strict(),
  output:z.object({records:z.array(materialSchema),matches:z.array(matchSchema),cached:z.boolean(),truncated:z.boolean(),
    unavailable:searchResultSchema.shape.unavailable})});
export const deliveryPreview=defineRpc({name:"flow.delivery-preview",input:z.object({fileRef:materialRef,offset}).strict(),
  output:z.object({chunk:z.string(),next:offset,total:offset,cached:z.boolean()})});
