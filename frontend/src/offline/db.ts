import { type DBSchema, type IDBPDatabase, openDB, deleteDB } from "idb";

/**
 * Tenant-scoped offline layer:
 * - `cache`: SWR API snapshots keyed `v1:<user_id>:<merchant_id>:<resource>`
 * - `drafts`: form drafts that survive navigation / refresh
 * - `outbox`: sequential FIFO mutations with pre-generated Idempotency-Key
 *
 * Everything is wiped on logout, `403`, or a role downgrade.
 */
interface MyStoreDB extends DBSchema {
  cache: {
    key: string;
    value: { key: string; data: unknown; updatedAt: number };
  };
  drafts: {
    key: string;
    value: { key: string; data: unknown; updatedAt: number };
  };
  outbox: {
    key: number;
    value: {
      id?: number;
      method: "POST" | "PATCH" | "PUT" | "DELETE";
      path: string;
      body?: unknown;
      idempotencyKey: string;
      createdAt: number;
      status: "queued" | "sending" | "failed";
    };
    indexes: { "by-status": string };
  };
}

const DB_NAME = "mystore";
const DB_VERSION = 1;
let dbPromise: Promise<IDBPDatabase<MyStoreDB>> | null = null;

export function db(): Promise<IDBPDatabase<MyStoreDB>> {
  dbPromise ??= openDB<MyStoreDB>(DB_NAME, DB_VERSION, {
    upgrade(database) {
      database.createObjectStore("cache", { keyPath: "key" });
      database.createObjectStore("drafts", { keyPath: "key" });
      const outbox = database.createObjectStore("outbox", {
        keyPath: "id",
        autoIncrement: true,
      });
      outbox.createIndex("by-status", "status");
    },
  });
  return dbPromise;
}

export function cacheKey(userId: string, merchantId: string, resource: string): string {
  return `v1:${userId}:${merchantId}:${resource}`;
}

export async function cacheGet<T>(key: string): Promise<T | undefined> {
  const record = await (await db()).get("cache", key);
  return record?.data as T | undefined;
}

export async function cacheSet(key: string, data: unknown): Promise<void> {
  await (await db()).put("cache", { key, data, updatedAt: Date.now() });
}

export async function draftSet(key: string, data: unknown): Promise<void> {
  await (await db()).put("drafts", { key, data, updatedAt: Date.now() });
}

export async function draftGet<T>(key: string): Promise<T | undefined> {
  const record = await (await db()).get("drafts", key);
  return record?.data as T | undefined;
}

export async function draftClear(key: string): Promise<void> {
  await (await db()).delete("drafts", key);
}

export async function outboxAdd(entry: {
  method: "POST" | "PATCH" | "PUT" | "DELETE";
  path: string;
  body?: unknown;
  idempotencyKey: string;
}): Promise<number> {
  return (await db()).add("outbox", {
    ...entry,
    createdAt: Date.now(),
    status: "queued",
  });
}

export async function outboxAll() {
  return (await db()).getAllFromIndex("outbox", "by-status", "queued");
}

export async function outboxRemove(id: number): Promise<void> {
  await (await db()).delete("outbox", id);
}

/** Security wipe: called on logout, 403, or role downgrade. */
export async function wipeOfflineData(): Promise<void> {
  if (dbPromise) {
    const database = await dbPromise;
    database.close();
    dbPromise = null;
  }
  await deleteDB(DB_NAME);
}
