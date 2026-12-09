import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createElement } from "react";
import satori from "satori";
import { Resvg } from "@resvg/resvg-js";
import { expect, it } from "vitest";

const require = createRequire(import.meta.url);

it("renders a native PNG with the project's mono face", async () => {
  const font = await readFile(
    require.resolve("@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-600-normal.woff"),
  );
  const svg = await satori(
    createElement(
      "div",
      {
        style: {
          display: "flex",
          fontFamily: "IBM Plex Mono",
          fontWeight: 600,
          fontSize: 48,
          color: "#172d43",
          background: "#f1f5f2",
          width: "100%",
          height: "100%",
          padding: 48,
        },
      },
      "ColdFeet · Render check",
    ),
    {
      width: 1080,
      height: 1350,
      fonts: [{ name: "IBM Plex Mono", weight: 600, data: font }],
    },
  );
  const png = new Resvg(svg).render().asPng();
  expect(png.toString("hex", 0, 8)).toBe("89504e470d0a1a0a");
  expect(png.readUInt32BE(16)).toBe(1080);
  expect(png.readUInt32BE(20)).toBe(1350);
});
