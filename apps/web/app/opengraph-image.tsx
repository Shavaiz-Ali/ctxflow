import { ImageResponse } from "next/og";

export const alt =
  "CtxFlow Documentation — Local context for your coding agents";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        width: "100%",
        height: "100%",
        background: "#131416",
        color: "#F3F3F0",
        padding: 96,
      }}
    >
      <div style={{ color: "#E65B45", fontSize: 40, fontWeight: 700 }}>
        CtxFlow
      </div>
      <div style={{ fontSize: 82, fontWeight: 700, marginTop: 16 }}>
        Documentation
      </div>
      <div style={{ fontSize: 34, marginTop: 24 }}>
        Local context for your coding agents
      </div>
    </div>,
    size,
  );
}
