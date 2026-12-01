import { ScreenSurface } from "@/components/screen-surface";
import { screenForPath } from "@/components/screen-registry";

export default function HomePage() {
  const screen = screenForPath("/");
  if (!screen) throw new Error("Overview screen contract is missing");
  return <ScreenSurface screen={screen} />;
}
