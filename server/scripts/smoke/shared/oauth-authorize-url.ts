export interface BuildAuthorizeUrlOptions {
  clientId: string;
  redirectUri: string;
  scopes: string[];
  /** When set (from HUBSPOT_INSTALL_URL), used verbatim instead of building the URL. */
  installUrlOverride?: string;
}

export function buildAuthorizeUrl(options: BuildAuthorizeUrlOptions): string {
  if (options.installUrlOverride) {
    return options.installUrlOverride;
  }
  const url = new URL("https://app.hubspot.com/oauth/authorize");
  url.searchParams.set("client_id", options.clientId);
  url.searchParams.set("redirect_uri", options.redirectUri);
  url.searchParams.set("scope", options.scopes.join(" "));
  return url.toString();
}
