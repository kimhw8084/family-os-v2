#!/usr/bin/env python3
"""Build labeled, review-sized contact sheets from the 45 route captures."""

from pathlib import Path
import re
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "evidence/screenshots"
OUTPUT = SOURCE / "review-contact-sheets"
PROFILES = ("chromium-desktop", "webkit-desktop", "chromium-mobile", "webkit-mobile")


def route_label(path: Path, profile: str) -> str:
    name = path.name.removesuffix(f"-{profile}.png")
    return "/" if name == "overview" else "/" + name.replace("--", "/")


def main() -> None:
    if not shutil.which("magick"):
        raise SystemExit("ImageMagick 'magick' is required to make review contact sheets")
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for profile in PROFILES:
        obsolete = OUTPUT / f"{profile}.png"
        if obsolete.exists():
            obsolete.unlink()
        captures = sorted(SOURCE.glob(f"*-{profile}.png"))
        if len(captures) != 45:
            raise SystemExit(f"{profile}: expected 45 route captures, found {len(captures)}")
        mobile = profile.endswith("mobile")
        columns = 5 if mobile else 3
        thumbnail = "220x380" if mobile else "320x190"
        geometry = "236x410+8+12" if mobile else "336x220+8+12"
        for page in range(3):
            args: list[str] = ["magick", "montage"]
            for capture in captures[page * 15 : (page + 1) * 15]:
                args.extend(["-label", route_label(capture, profile), "-thumbnail", thumbnail, str(capture)])
            args.extend([
                "-font", "Arial", "-pointsize", "12", "-background", "#f4f4f5",
                "-fill", "#171717", "-tile", f"{columns}x", "-geometry", geometry,
                str(OUTPUT / f"{profile}-{page + 1:02d}.png"),
            ])
            subprocess.run(args, check=True)


if __name__ == "__main__":
    main()
