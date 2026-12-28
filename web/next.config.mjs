/** @type {import('next').NextConfig} */
const nextConfig = {
  // The coach's knowledge base is read from disk (lib/ai/research/research-index.ts).
  outputFileTracingIncludes: { '/api/ai/chat': ['./research-index/*.{gz,bin}'] },
  images: {
    unoptimized: true,
  },
  // The self-hosted font files (public/fonts, see app/fonts.css) are named by content hash,
  // so, like Next's own static files, they can be cached for a year without going stale.
  async headers() {
    return [
      {
        source: '/fonts/:file([^/]+\\.woff2)',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
    ]
  },
}

export default nextConfig
