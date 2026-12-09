import { z } from "zod";

const sequence = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const watchParams = z.strictObject({
  projectId: z.uuid(),
  sessionId: z.uuid(),
  after: sequence,
});
export const liveStatusParams = z.strictObject({ projectId: z.uuid() });
export const noticeSchema = z.strictObject({
  id: z.uuid(),
  sequence,
  kind: z.enum(["context.created", "context.updated", "context.deleted"]),
});
export const watchResult = z.strictObject({
  events: z.array(noticeSchema).max(12),
  gap: z.boolean(),
});
export const liveStatusResult = z.strictObject({
  subscriptions: z.number().int().nonnegative(),
});
export type WatchParams = z.infer<typeof watchParams>;
export type WatchResult = z.infer<typeof watchResult>;
