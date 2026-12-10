import type { NextConfig } from "next";

const config: NextConfig = {
  serverExternalPackages: ["@resvg/resvg-js"],
  outputFileTracingIncludes: {
    "/api/tickets/\\[id\\]/receipt": [
      "./node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
      "./node_modules/@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2",
      "./node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-600-normal.woff",
    ],
  },
};

export default config;
