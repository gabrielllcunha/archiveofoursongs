import { extractAlbumAccentColor } from "@/utils/albumAccentColor";

export type ShareStoryKind = "album" | "artist" | "track";

export interface ShareStoryItem {
  month: string;
  name: string;
  artist: string;
  imageUrl: string;
  scrobbles: number;
}

export interface ShareStoryPayload {
  kind: ShareStoryKind;
  year: number;
  username: string | null;
  items: ShareStoryItem[];
}

const STORY_WIDTH = 1080;
const STORY_HEIGHT = 1920;
const GRID_COLS = 3;
const GRID_ROWS = 4;
const COL_GAP = 28;
const COVER_SIZE = 268;
const SIDE_PAD = Math.floor((STORY_WIDTH - COVER_SIZE * GRID_COLS - COL_GAP * (GRID_COLS - 1)) / 2);

function kindLabel(kind: ShareStoryKind) {
  if (kind === "artist") return "Most listened artists";
  if (kind === "track") return "Most listened tracks";
  return "Most listened albums";
}

function storyFilename(payload: ShareStoryPayload) {
  return `archive-of-our-songs-${payload.year}-${payload.kind}s.png`;
}

async function bitmapFromBlob(blob: Blob): Promise<ImageBitmap | null> {
  try {
    return await createImageBitmap(blob);
  } catch {
    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = document.createElement("img");
      img.src = objectUrl;
      await img.decode();
      return await createImageBitmap(img);
    } catch {
      return null;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

async function loadCoverBitmap(imageUrl: string): Promise<ImageBitmap | null> {
  const trimmed = imageUrl.trim();
  if (!trimmed) return null;
  const res = await fetch(`/api/album-image?url=${encodeURIComponent(trimmed)}`);
  if (!res.ok) return null;
  const blob = await res.blob();
  return bitmapFromBlob(blob);
}

function ellipsize(ctx: CanvasRenderingContext2D, text: string, maxWidth: number) {
  const value = text.trim();
  if (!value) return "";
  if (ctx.measureText(value).width <= maxWidth) return value;
  let clipped = value;
  while (clipped.length > 1 && ctx.measureText(`${clipped}…`).width > maxWidth) clipped = clipped.slice(0, -1);
  return `${clipped}…`;
}

function drawCover(ctx: CanvasRenderingContext2D, bitmap: ImageBitmap | null, x: number, y: number, size: number, rounded: boolean) {
  ctx.save();
  ctx.beginPath();
  if (rounded) ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  else ctx.roundRect(x, y, size, size, 14);
  ctx.closePath();
  ctx.clip();
  if (bitmap) {
    const scale = Math.max(size / bitmap.width, size / bitmap.height);
    const drawWidth = bitmap.width * scale;
    const drawHeight = bitmap.height * scale;
    ctx.drawImage(bitmap, x + (size - drawWidth) / 2, y + (size - drawHeight) / 2, drawWidth, drawHeight);
  } else {
    ctx.fillStyle = "rgba(255,255,255,0.06)";
    ctx.fillRect(x, y, size, size);
  }
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  if (rounded) ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  else ctx.roundRect(x, y, size, size, 14);
  ctx.strokeStyle = "rgba(255,255,255,0.14)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}

export async function renderShareStoryCard(payload: ShareStoryPayload): Promise<Blob> {
  await document.fonts.ready;
  await Promise.all([
    document.fonts.load('500 20px Outfit'),
    document.fonts.load('500 22px Outfit'),
    document.fonts.load('500 24px Outfit'),
    document.fonts.load('500 28px Outfit'),
    document.fonts.load('500 72px Fraunces'),
  ]);

  const canvas = document.createElement("canvas");
  canvas.width = STORY_WIDTH;
  canvas.height = STORY_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not create story canvas");

  const items = payload.items.slice(0, 12);
  const bitmaps = await Promise.all(items.map((item) => loadCoverBitmap(item.imageUrl)));
  const accentSource = items.find((item) => item.imageUrl)?.imageUrl || "";
  const accent = accentSource ? await extractAlbumAccentColor(accentSource) : null;

  ctx.fillStyle = "#0b0a09";
  ctx.fillRect(0, 0, STORY_WIDTH, STORY_HEIGHT);

  const glow = accent || "196, 122, 98";
  const topGlow = ctx.createRadialGradient(STORY_WIDTH / 2, 160, 40, STORY_WIDTH / 2, 220, 640);
  topGlow.addColorStop(0, `rgba(${glow}, 0.32)`);
  topGlow.addColorStop(1, "rgba(11, 10, 9, 0)");
  ctx.fillStyle = topGlow;
  ctx.fillRect(0, 0, STORY_WIDTH, STORY_HEIGHT);

  ctx.textAlign = "center";
  ctx.fillStyle = "rgba(244, 239, 232, 0.96)";
  ctx.font = '500 72px Fraunces, serif';
  ctx.fillText(String(payload.year), STORY_WIDTH / 2, 128);

  ctx.fillStyle = "rgba(244, 239, 232, 0.7)";
  ctx.font = '500 28px Outfit, sans-serif';
  ctx.fillText(kindLabel(payload.kind), STORY_WIDTH / 2, 178);

  const gridTop = 268;
  const rowHeight = 368;
  const rounded = payload.kind === "artist";

  for (let index = 0; index < GRID_COLS * GRID_ROWS; index += 1) {
    const item = items[index];
    const col = index % GRID_COLS;
    const row = Math.floor(index / GRID_COLS);
    const x = SIDE_PAD + col * (COVER_SIZE + COL_GAP);
    const y = gridTop + row * rowHeight;
    const centerX = x + COVER_SIZE / 2;

    ctx.fillStyle = "rgba(244, 239, 232, 0.55)";
    ctx.font = '500 20px Outfit, sans-serif';
    ctx.letterSpacing = "0.14em";
    ctx.fillText((item?.month || "").toUpperCase(), centerX, y);
    ctx.letterSpacing = "0";

    drawCover(ctx, bitmaps[index] || null, x, y + 18, COVER_SIZE, rounded);

    if (payload.kind === "artist") {
      ctx.fillStyle = "rgba(244, 239, 232, 0.94)";
      ctx.font = '500 22px Outfit, sans-serif';
      ctx.fillText(ellipsize(ctx, item?.name || "", COVER_SIZE), centerX, y + COVER_SIZE + 50);
    }
  }

  for (const bitmap of bitmaps) bitmap?.close();

  ctx.fillStyle = "rgba(244, 239, 232, 0.48)";
  ctx.font = '500 24px Outfit, sans-serif';
  if (payload.username) ctx.fillText(`last.fm/${payload.username}`, STORY_WIDTH / 2, 1818);
  ctx.fillText("archiveofoursongs", STORY_WIDTH / 2, 1856);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Could not export story image");
  return blob;
}

export function downloadShareStoryCard(blob: Blob, payload: ShareStoryPayload) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = storyFilename(payload);
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export async function shareShareStoryCard(blob: Blob, payload: ShareStoryPayload): Promise<"shared" | "downloaded" | "cancelled"> {
  const file = new File([blob], storyFilename(payload), { type: "image/png" });
  const shareData = { files: [file], title: `${payload.year} ${kindLabel(payload.kind)}`, text: `${payload.year} · ${kindLabel(payload.kind)}` };
  if (typeof navigator.canShare === "function" && navigator.canShare(shareData) && typeof navigator.share === "function") {
    try {
      await navigator.share(shareData);
      return "shared";
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
    }
  }
  downloadShareStoryCard(blob, payload);
  return "downloaded";
}

export function canShareStoryFiles() {
  if (typeof navigator === "undefined" || typeof navigator.canShare !== "function") return false;
  try {
    const file = new File([new Blob(["x"], { type: "image/png" })], "story.png", { type: "image/png" });
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}
