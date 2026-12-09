import { randomUUID } from "node:crypto";
import {
  type Attribution,
  type ContextEvent,
  contextEventSchema,
  id,
  now,
  recordVersion,
} from "@ctxflow/core";
import type { EventRepository, StoredEvent } from "@ctxflow/storage";

type EventMetadata = "id" | "timestamp" | "schemaVersion";
type WithoutMetadata<T> = T extends ContextEvent
  ? Omit<T, EventMetadata | keyof Attribution> & Partial<Attribution>
  : never;
export type EventInput = WithoutMetadata<ContextEvent>;

export function createEvent(input: EventInput): ContextEvent {
  return contextEventSchema.parse({
    ...input,
    id: randomUUID(),
    timestamp: now(),
    schemaVersion: recordVersion,
  });
}

/** Replay in database sequence order. Save each sequence after successfully applying the event. */
export class LocalEventBus {
  constructor(private readonly events: EventRepository) {}

  publish(event: ContextEvent): { sequence: number; inserted: boolean } {
    return this.events.append(event);
  }

  position(): number {
    return this.events.position();
  }

  read(projectId: string, after = 0, limit = 100): StoredEvent[] {
    if (
      !Number.isSafeInteger(after) ||
      after < 0 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 200
    ) {
      throw new Error(
        "Use a nonnegative event cursor and a page size of 1 through 200.",
      );
    }
    return this.events.list(id.parse(projectId), after, limit);
  }
}
