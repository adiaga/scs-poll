import { Prisma } from "@prisma/client";

/**
 * Prisma JSON column bridges: the generated client's JsonValue/InputJsonValue
 * types don't structurally overlap with our typed definitions, so all
 * definition/mapping/answer reads and writes go through these casts.
 */

export function fromJson<T>(value: unknown): T {
  return value as T;
}

export function toJsonInput(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}
