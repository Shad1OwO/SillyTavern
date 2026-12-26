import type { NextConfig } from 'next';

const backendUrl = (process.env.ST_BACKEND_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');

const nextConfig: NextConfig = {
    reactStrictMode: true,
    turbopack: {
        root: __dirname,
    },
    images: {
        unoptimized: true,
    },
    async rewrites() {
        return {
            beforeFiles: [],
            afterFiles: [
                // Express backend API & CSRF/version endpoints (streaming /api/backends/* handled by route handler)
                { source: '/csrf-token', destination: `${backendUrl}/csrf-token` },
                { source: '/version', destination: `${backendUrl}/version` },
                { source: '/callback/:path*', destination: `${backendUrl}/callback/:path*` },
                { source: '/proxy/:path*', destination: `${backendUrl}/proxy/:path*` },
                { source: '/api/:path*', destination: `${backendUrl}/api/:path*` },

                // Express user/character/static asset routes
                { source: '/thumbnail/:path*', destination: `${backendUrl}/thumbnail/:path*` },
                { source: '/locales/:path*', destination: `${backendUrl}/locales/:path*` },
                { source: '/characters/:path*', destination: `${backendUrl}/characters/:path*` },
                { source: '/backgrounds/:path*', destination: `${backendUrl}/backgrounds/:path*` },
                { source: '/user/:path*', destination: `${backendUrl}/user/:path*` },
                { source: '/User Avatars/:path*', destination: `${backendUrl}/User Avatars/:path*` },
                { source: '/img/:path*', destination: `${backendUrl}/img/:path*` },
                { source: '/sounds/:path*', destination: `${backendUrl}/sounds/:path*` },
                { source: '/scripts/extensions/third-party/:path*', destination: `${backendUrl}/scripts/extensions/third-party/:path*` },
                { source: '/css/user.css', destination: `${backendUrl}/css/user.css` },
            ],
            fallback: [],
        };
    },
};

export default nextConfig;
