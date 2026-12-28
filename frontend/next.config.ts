import type { NextConfig } from "next";

// El navegador solo habla con esta web; ella reenvía /api al servidor de FastAPI.
// Se fija al compilar: en Docker llega como argumento de construcción.
const apiUrl = process.env.API_URL ?? "http://127.0.0.1:8000";

const nextConfig: NextConfig = {
  output: "standalone",
  // La compresión retendría el texto del asistente en lugar de mostrarlo según llega.
  compress: false,
  turbopack: {
    root: __dirname,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiUrl}/api/:path*` }];
  },
};

export default nextConfig;
