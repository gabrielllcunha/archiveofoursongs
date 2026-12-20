import { NextApiRequest, NextApiResponse } from "next";
import { withLastfmScraperPage } from "@/utils/server/withLastfmScraperPage";
import { requireSupabaseAnonClientFromBearer } from "@/utils/server/requireSupabaseAnonFromBearer";
import { scrapeYearlyTop } from "@/utils/server/scrapeYearlyTop";
import type { YearlyDataType } from "@/services/supabaseService";

function isYearlyDataType(value: unknown): value is YearlyDataType {
  return value === "albums" || value === "artists" || value === "songs";
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const { year, target_account, type } = req.body;
  const username = process.env.ACCOUNT_LOGIN;
  const password = process.env.ACCOUNT_PASSWORD;

  if (!username || !password || !target_account || !isYearlyDataType(type) || !Number.isFinite(Number(year))) {
    return res.status(400).json({ error: "Required authentication details are missing" });
  }

  const auth = requireSupabaseAnonClientFromBearer(req, res);
  if (!auth) return;

  try {
    const entries = await withLastfmScraperPage(username, password, (page) => scrapeYearlyTop(page, target_account, Number(year), type));
    return res.status(200).json(entries);
  } catch (error) {
    console.error("Failed to fetch yearly top:", error);
    return res.status(500).json({ error: "Failed to fetch yearly top" });
  }
}
