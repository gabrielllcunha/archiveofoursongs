import type { YearlyDataType } from "@/services/supabaseService";
import type { YearTopEntry } from "@/models/yearTop";
import * as idbYearlyTop from "@/services/storage/idbYearlyTop";

export const yearlyTopStorage = {
  async getYearlyTop(lastfmUsername: string, year: number, type: YearlyDataType): Promise<YearTopEntry[] | null> {
    if (typeof window === "undefined" || typeof indexedDB === "undefined") return null;
    return idbYearlyTop.getYearlyTop(lastfmUsername, year, type);
  },

  async storeYearlyTop(lastfmUsername: string, year: number, type: YearlyDataType, entries: YearTopEntry[]): Promise<YearTopEntry[]> {
    if (typeof window !== "undefined" && typeof indexedDB !== "undefined") {
      await idbYearlyTop.storeYearlyTop(lastfmUsername, year, type, entries);
    }
    return entries;
  },
};
