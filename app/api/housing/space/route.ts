import { readRentalSpace } from "@/lib/server/obsidian";
import { privateImageResponse } from "@/lib/server/private-image";

export async function GET(request: Request) {
  return privateImageResponse(request, readRentalSpace, "rank");
}
