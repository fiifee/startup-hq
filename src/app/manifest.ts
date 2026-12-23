import type { MetadataRoute } from "next";

/** Lets a phone or laptop install Startup HQ as an app. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Startup HQ",
    short_name: "HQ",
    start_url: "/",
    display: "standalone",
    background_color: "#161513",
    theme_color: "#161513",
    icons: [192, 512].map((s) => ({ src: `/app-icon/${s}`, sizes: `${s}x${s}`, type: "image/png" })),
    shortcuts: [
      { name: "Tasks", url: "/tasks?who=me" },
      { name: "Contacts", url: "/contacts" },
      { name: "Expenses", url: "/expenses" },
    ],
  };
}
