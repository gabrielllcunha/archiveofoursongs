import type { NextApiRequest, NextApiResponse } from "next";

const ALLOWED_HOSTS = [
  "lastfm.freetls.fastly.net",
  "lastfm-img.freetls.fastly.net",
  "lastfm-img2.akamaized.net",
];

function sniffImageType(buffer: Buffer): string | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return "image/png";
  if (buffer.length >= 6 && buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) return "image/gif";
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

function parseAllowedAlbumImageUrl(raw: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol === "http:") parsed.protocol = "https:";
  if (parsed.protocol !== "https:") return null;
  const host = parsed.hostname.toLowerCase();
  if (ALLOWED_HOSTS.includes(host)) return parsed;
  if (host.endsWith(".last.fm") || host.endsWith(".lst.fm")) return parsed;
  if (host.endsWith(".supabase.co")) return parsed;
  return null;
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const url = typeof req.query.url === "string" ? req.query.url : "";
  const parsed = url ? parseAllowedAlbumImageUrl(url) : null;
  if (!parsed) {
    return res.status(400).json({ error: "Invalid image url" });
  }

  const upstream = await fetch(parsed.toString(), { headers: { Accept: "image/*" } }).catch(() => null);
  if (!upstream?.ok) {
    return res.status(502).json({ error: "Could not load image" });
  }

  const buffer = Buffer.from(await upstream.arrayBuffer());
  if (buffer.length < 16 || buffer.length > 4 * 1024 * 1024) {
    return res.status(400).json({ error: "Invalid image size" });
  }

  const sniffed = sniffImageType(buffer);
  const headerType = upstream.headers.get("content-type") || "";
  const contentType = headerType.startsWith("image/") ? headerType : sniffed;
  if (!contentType) {
    return res.status(400).json({ error: "Not an image" });
  }

  res.setHeader("Content-Type", contentType);
  res.setHeader("Cache-Control", "public, max-age=604800, stale-while-revalidate=86400");
  return res.status(200).send(buffer);
}
