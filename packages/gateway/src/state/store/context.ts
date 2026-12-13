import type { Db } from "../db.ts";
import type { Store } from "../store.ts";

/**
 * What the store's area modules work with: the database, the clock the store was given, and the
 * store itself, for the methods of other areas.
 */
export interface StoreContext {
  readonly store: Store;
  readonly db: Db;
  /** The store's clock (tests give their own). */
  now(): Date;
  /** Now, as the ISO string that rows are stamped with. */
  iso(): string;
}
