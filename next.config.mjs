/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ["better-sqlite3", "@maxmind/geoip2-node"],
  experimental: {
    nodeMiddleware: true,
  },
  eslint: {
    ignoreDuringBuilds: false,
    dirs: ["src"],
  },
  // Compatibilitat amb les URLs antigues (abans del refactor de la portada
  // pública). Les rutes de l'app han migrat de / a /app/. Aquestes
  // redireccions permanents eviten trencar enllaços externs o marcadors.
  async redirects() {
    return [
      { source: "/editor", destination: "/app/editor", permanent: true },
      { source: "/editor/:path*", destination: "/app/editor/:path*", permanent: true },
      { source: "/library", destination: "/app/library", permanent: true },
      { source: "/library/:path*", destination: "/app/library/:path*", permanent: true },
      { source: "/admin", destination: "/app/admin", permanent: true },
      { source: "/admin/:path*", destination: "/app/admin/:path*", permanent: true },
    ]
  },
  // Depurador del transcriptor (admin): una pàgina estàtica a public/depurador/ (còpia de la del
  // transcriptor, tools/copia_depurador.py). Les dades les dona /api/admin/depurador/, només a admins.
  // Mostres dels instruments del reproductor (public/audio/v1/, scripts/prepare-samples.mjs): la
  // ruta porta la versió, així que es poden desar per sempre (un canvi de mostres va a v2/).
  async headers() {
    return [
      {
        source: "/audio/v1/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ]
  },
  async rewrites() {
    return [
      { source: "/depurador", destination: "/depurador/index.html" },
    ]
  },
}

export default nextConfig
