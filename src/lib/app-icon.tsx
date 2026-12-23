import { ImageResponse } from "next/og";

/** The home-screen icon, drawn so there are no image files to keep in step. */
export const appIcon = (size: number) =>
  new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "#161513", color: "#f6f5f1", fontSize: size * 0.42, fontWeight: 700, letterSpacing: -size * 0.02 }}>
        HQ
      </div>
    ),
    { width: size, height: size },
  );
