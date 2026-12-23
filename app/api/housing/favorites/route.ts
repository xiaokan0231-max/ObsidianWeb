import { HOUSING_PATH, readRentals } from "@/lib/housing";
import { favoriteList } from "@/lib/housing-favorites";
import { HOUSING_FAVORITES_PATH } from "@/lib/vault-boundary.mjs";
import { readJson } from "@/lib/server/api";
import { readNote, readNoteOrNull, usesPublishedVault, writeNote } from "@/lib/server/obsidian";
import { createSerialQueue } from "@/lib/server/serial-queue";

const serialize = createSerialQueue();
const headers = { "Cache-Control": "private, no-store", "Cross-Origin-Resource-Policy": "same-origin" };
const failure = (status: number) => Response.json({ ok: false }, { status, headers });

function local(request: Request) {
  return !usesPublishedVault() && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(request.url).hostname);
}

export async function GET(request: Request) {
  if (!local(request)) return failure(404);
  try {
    const note = await readNoteOrNull(HOUSING_FAVORITES_PATH);
    return Response.json({ stars: favoriteList(note?.content).stars }, { headers });
  } catch {
    return failure(502);
  }
}

export async function POST(request: Request) {
  if (!local(request)) return failure(404);
  const body = await readJson<{ url?: unknown; starred?: unknown }>(request)
    .catch(error => failure(error.status ?? 400));
  if (body instanceof Response) return body;
  const { url, starred } = body ?? {};
  if (typeof url !== "string" || typeof starred !== "boolean") return failure(400);
  try {
    // 两个浏览器可以同时点不同房源。只接收单项意图，排到自己时重读最新笔记。
    return await serialize(async () => {
      const catalog = readRentals((await readNote(HOUSING_PATH)).content);
      const row = catalog.listings.find(item => item.url === url);
      if (!row) return failure(400);
      const note = await readNoteOrNull(HOUSING_FAVORITES_PATH);
      const list = favoriteList(note?.content);
      if (list.stars.includes(url) === starred) return Response.json({ stars: list.stars }, { headers });
      const next = list.update(row, starred);
      await writeNote(HOUSING_FAVORITES_PATH, next);
      const saved = await readNote(HOUSING_FAVORITES_PATH);
      if (saved.content !== next) return failure(409);
      return Response.json({ stars: favoriteList(saved.content).stars }, { headers });
    });
  } catch {
    return failure(502);
  }
}
