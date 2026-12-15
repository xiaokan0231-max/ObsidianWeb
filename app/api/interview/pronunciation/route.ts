import { readInterviewAudio } from "@/lib/server/obsidian";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const headers = { "Cache-Control": "private, no-store", "Cross-Origin-Resource-Policy": "same-origin" };
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return new Response(null, { status: 404, headers });
  const bytes = await readInterviewAudio(url.searchParams.get("clip") ?? "").catch(() => null);
  if (!bytes) return new Response(null, { status: 404, headers });
  return new Response(bytes, { headers: { ...headers, "Content-Type": "audio/mpeg" } });
}
