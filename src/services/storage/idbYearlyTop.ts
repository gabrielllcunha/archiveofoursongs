import type { YearlyDataType } from "@/services/supabaseService";
import type { YearTopEntry } from "@/models/yearTop";
import { openArchiveDb } from "./openArchiveDb";
import { STORE_YEARLY_DATA } from "./schema";

function yearlyTopKey(lastfmUsername: string, year: number, type: YearlyDataType) {
  return `${lastfmUsername}::${year}::${type}::top`;
}

export async function getYearlyTop(lastfmUsername: string, year: number, type: YearlyDataType): Promise<YearTopEntry[] | null> {
  try {
    const db = await openArchiveDb();
    return await new Promise<YearTopEntry[] | null>((resolve, reject) => {
      const tx = db.transaction(STORE_YEARLY_DATA, "readonly");
      const store = tx.objectStore(STORE_YEARLY_DATA);
      const req = store.get(yearlyTopKey(lastfmUsername, year, type));
      req.onerror = () => reject(req.error ?? new Error("IDB get failed"));
      req.onsuccess = () => {
        const raw = req.result as YearTopEntry[] | undefined;
        resolve(raw ?? null);
      };
    });
  } catch {
    return null;
  }
}

export async function storeYearlyTop(lastfmUsername: string, year: number, type: YearlyDataType, entries: YearTopEntry[]): Promise<void> {
  const db = await openArchiveDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_YEARLY_DATA, "readwrite");
    const store = tx.objectStore(STORE_YEARLY_DATA);
    store.put(entries, yearlyTopKey(lastfmUsername, year, type));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IDB write failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IDB transaction aborted"));
  });
}
