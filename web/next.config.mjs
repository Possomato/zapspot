const backendOrigin = process.env.ZAPSPOT_LOCAL_API_ORIGIN;

export default {
  poweredByHeader: false,
  async rewrites() {
    if (!backendOrigin) return [];
    const url = new URL(backendOrigin);
    const paths = [
      "/checkout/:path*", "/conta/:path*", "/onboarding/:path*", "/oauth/:path*",
      "/admin/:path*", "/webhooks/:path*", "/workflow-actions/:path*", "/crm/:path*", "/health",
      "/ready", "/health/sync", "/inbox", "/api/inbox/:path*", "/site/inbox.js", "/site/inbox.css", "/site/whatsapp-signup.js",
    ];
    return {
      beforeFiles: paths.map(source => ({ source, destination: url.origin + source })),
    };
  },
};
