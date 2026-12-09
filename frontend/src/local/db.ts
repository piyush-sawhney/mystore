import { type DBSchema, type IDBPDatabase, deleteDB, openDB } from "idb";

import type {
  LocalCustomer,
  LocalItem,
  LocalOrder,
  LocalShop,
  LocalSnapshot,
  LocalSummary,
} from "./types";

/**
 * Guest data lives in its own database so the authenticated offline wipe
 * (`mystore` DB) can never delete a browser-only shop.
 */
interface LocalDB extends DBSchema {
  shop: { key: string; value: LocalShop };
  items: { key: string; value: LocalItem };
  customers: { key: string; value: LocalCustomer };
  orders: { key: string; value: LocalOrder };
  meta: { key: string; value: { key: string; value: unknown } };
}

const DB_NAME = "mystore-local";
const DB_VERSION = 1;
let dbPromise: Promise<IDBPDatabase<LocalDB>> | null = null;

export function localDb(): Promise<IDBPDatabase<LocalDB>> {
  dbPromise ??= openDB<LocalDB>(DB_NAME, DB_VERSION, {
    upgrade(database) {
      database.createObjectStore("shop", { keyPath: "id" });
      database.createObjectStore("items", { keyPath: "id" });
      database.createObjectStore("customers", { keyPath: "id" });
      database.createObjectStore("orders", { keyPath: "id" });
      database.createObjectStore("meta", { keyPath: "key" });
    },
  });
  return dbPromise;
}

function byNewest<T extends { createdAt: number }>(rows: T[]): T[] {
  return rows.sort((left, right) => right.createdAt - left.createdAt);
}

export async function loadLocalSnapshot(): Promise<LocalSnapshot> {
  const database = await localDb();
  const [shop, items, customers, orders, metaRows] = await Promise.all([
    database.get("shop", "shop"),
    database.getAll("items"),
    database.getAll("customers"),
    database.getAll("orders"),
    database.getAll("meta"),
  ]);
  return {
    shop: shop ?? null,
    items: byNewest(items),
    customers: byNewest(customers),
    orders: byNewest(orders),
    meta: Object.fromEntries(metaRows.map((row) => [row.key, row.value])),
  };
}

export async function localSummary(): Promise<LocalSummary> {
  const database = await localDb();
  const [items, customers, orders] = await Promise.all([
    database.count("items"),
    database.count("customers"),
    database.count("orders"),
  ]);
  return { items, customers, orders };
}

export async function saveShop(shop: LocalShop): Promise<void> {
  await (await localDb()).put("shop", shop);
}

export async function saveItem(item: LocalItem): Promise<void> {
  await (await localDb()).put("items", item);
}

export async function getItem(id: string): Promise<LocalItem | undefined> {
  return (await localDb()).get("items", id);
}

export async function removeItem(id: string): Promise<void> {
  await (await localDb()).delete("items", id);
}

export async function getCustomer(id: string): Promise<LocalCustomer | undefined> {
  return (await localDb()).get("customers", id);
}

export async function saveCustomer(customer: LocalCustomer): Promise<void> {
  await (await localDb()).put("customers", customer);
}

export async function removeCustomer(id: string): Promise<void> {
  await (await localDb()).delete("customers", id);
}

export async function saveOrder(order: LocalOrder): Promise<void> {
  await (await localDb()).put("orders", order);
}

export async function getOrder(id: string): Promise<LocalOrder | undefined> {
  return (await localDb()).get("orders", id);
}

export async function removeOrder(id: string): Promise<void> {
  await (await localDb()).delete("orders", id);
}

export async function nextLocalOrderNumber(): Promise<string> {
  const database = await localDb();
  const current = await database.get("meta", "orderSeq");
  const next = Number(current?.value ?? 0) + 1;
  await database.put("meta", { key: "orderSeq", value: next });
  return `ORD-${String(next).padStart(4, "0")}`;
}

export async function clearLocalData(): Promise<void> {
  if (dbPromise) {
    const database = await dbPromise;
    database.close();
    dbPromise = null;
  }
  await deleteDB(DB_NAME);
}
