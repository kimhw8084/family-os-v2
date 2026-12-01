import { notFound } from "next/navigation";
import { ScreenSurface } from "@/components/screen-surface";
import { screenForPath } from "@/components/screen-registry";

export default async function WorkspacePage({ params }: { params: Promise<{ segments: string[] }> }) {
  const { segments } = await params;
  const path = `/${segments.join("/")}`;
  const screen = screenForPath(path);
  if (!screen) notFound();
  return <ScreenSurface screen={screen} />;
}
