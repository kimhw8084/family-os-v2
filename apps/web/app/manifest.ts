import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Family OS",
    short_name: "Family OS",
    description: "Private household wallet and purchase workspace",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#fafafa",
    theme_color: "#fafafa",
    icons: [
      { src: "/family-os-icon-192-0482459b474e.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/family-os-icon-512-327f7582f97a.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/family-os-icon-512-327f7582f97a.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
