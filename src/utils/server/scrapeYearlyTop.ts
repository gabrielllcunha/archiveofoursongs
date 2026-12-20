import type { Page } from "playwright-core";
import type { YearlyDataType } from "@/services/supabaseService";
import type { YearTopEntry } from "@/models/yearTop";

const YEAR_TOP_LIMIT = 10;

function libraryPath(type: YearlyDataType) {
  if (type === "songs") return "tracks";
  return type;
}

function parseScrobbles(value: string) {
  const qty = parseInt(value.replace(/,/g, "").split(/\s+/)[0] || "0", 10);
  return Number.isFinite(qty) ? qty : 0;
}

function upgradeLastfmImage(url: string) {
  return url.replace("/avatar70s/", "/avatar300s/").replace("/64s/", "/300x300/");
}

export async function scrapeYearlyTop(page: Page, targetAccount: string, year: number, type: YearlyDataType): Promise<YearTopEntry[]> {
  const url = `https://www.last.fm/user/${targetAccount}/library/${libraryPath(type)}?from=${year}-01-01&rangetype=year`;
  await page.goto(url, { timeout: 60000 });
  await page.waitForSelector("tbody[data-chart-date-range]", { timeout: 15000 });

  const rows = page.locator("tbody[data-chart-date-range] > tr");
  const rowCount = Math.min(YEAR_TOP_LIMIT, await rows.count());
  const entries: YearTopEntry[] = [];

  for (let index = 0; index < rowCount; index++) {
    const row = rows.nth(index);
    const name = (await row.locator(".chartlist-name a").getAttribute("title")) || (await row.locator(".chartlist-name a").innerText()).trim();
    if (!name) continue;
    const artist = type === "artists" ? "" : ((await row.locator(".chartlist-artist a").getAttribute("title")) || (await row.locator(".chartlist-artist").innerText()).trim());
    const scrobblesText = await row.locator(".chartlist-bar .chartlist-count-bar-value").innerText().catch(() => "0");
    const imageSrc = (await row.locator(".chartlist-image img, img").first().getAttribute("src").catch(() => "")) || "";
    entries.push({
      name,
      artist,
      imageUrl: imageSrc ? upgradeLastfmImage(imageSrc) : "",
      scrobbles: parseScrobbles(scrobblesText),
    });
  }

  return entries;
}
