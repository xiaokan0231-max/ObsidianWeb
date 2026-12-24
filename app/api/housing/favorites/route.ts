import { HOUSING_PATH, readRentals } from "@/lib/housing";
import { favoriteList } from "@/lib/housing-favorites";
import { validDraft, type ApplicationChange } from "@/lib/housing-application";
import { HOUSING_FAVORITES_PATH } from "@/lib/vault-boundary.mjs";
import { readJson } from "@/lib/server/api";
import { readNote, readNoteOrNull, usesPublishedVault, writeNote } from "@/lib/server/obsidian";
import { createSerialQueue } from "@/lib/server/serial-queue";

const serialize = createSerialQueue();
const headers = { "Cache-Control": "private, no-store", "Cross-Origin-Resource-Policy": "same-origin" };
const failure = (status: number) => Response.json({ ok: false }, { status, headers });
const success = ({ stars, applications }: ReturnType<typeof favoriteList>) => Response.json({ stars, applications }, { headers });

function local(request: Request) {
  return !usesPublishedVault() && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(request.url).hostname);
}

export async function GET(request: Request) {
  if (!local(request)) return failure(404);
  try {
    const note = await readNoteOrNull(HOUSING_FAVORITES_PATH);
    return success(favoriteList(note?.content));
  } catch {
    return failure(502);
  }
}

export async function POST(request: Request) {
  if (!local(request)) return failure(404);
  const body = await readJson<{ url?: unknown; starred?: unknown; application?: unknown; expected?: unknown }>(request)
    .catch(error => failure(error.status ?? 400));
  if (body instanceof Response) return body;
  const { url, starred, application, expected } = body ?? {};
  if (typeof url !== "string") return failure(400);
  let change: { starred: boolean } | ApplicationChange;
  if (application !== undefined) {
    if (starred !== undefined || (expected !== null && typeof expected !== "string")
      || (application !== null && !validDraft(application))) return failure(400);
    change = { url, application, expected };
  } else {
    if (typeof starred !== "boolean") return failure(400);
    change = { starred };
  }
  try {
    // 两个浏览器可以同时点不同房源。只接收单项意图，排到自己时重读最新笔记。
    return await serialize(async () => {
      const catalog = readRentals((await readNote(HOUSING_PATH)).content, { includeArchive: true });
      const row = catalog.listings.find(item => item.url === url) ?? catalog.archive?.find(item => item.url === url);
      if (!row) return failure(400);
      const note = await readNoteOrNull(HOUSING_FAVORITES_PATH);
      const list = favoriteList(note?.content);
      let next: string;
      if ("starred" in change) {
        const { starred } = change;
        if (list.stars.includes(url) === starred) return success(list);
        next = list.update(row, starred);
      } else {
        const { application, expected } = change;
        const latest = list.applications[url]?.at(-1);
        // 打开弹窗后另一端可能刚更新。过期的保存或撤销都不能抹掉新反馈。
        if ((latest?.at ?? null) !== expected) return failure(409);
        if (!latest && application === null) return success(list);
        if (application && latest?.status === application.status && latest.note === application.note) return success(list);
        next = list.record(row, application);
      }
      const verified = favoriteList(next);
      await writeNote(HOUSING_FAVORITES_PATH, next);
      const saved = await readNote(HOUSING_FAVORITES_PATH);
      if (saved.content !== next) return failure(409);
      return success(verified);
    });
  } catch {
    return failure(502);
  }
}
