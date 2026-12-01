import { getRuntime } from "@/lib/runtime.mjs";
import { getPushSettingsHttp, registerPushHttp, revokePushHttp } from "@/lib/notification-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return getPushSettingsHttp(await getRuntime(), request);
}

export async function POST(request: Request) {
  return registerPushHttp(await getRuntime(), request);
}

export async function DELETE(request: Request) {
  return revokePushHttp(await getRuntime(), request);
}
