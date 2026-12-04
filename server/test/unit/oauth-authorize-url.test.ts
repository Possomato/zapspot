import { describe, expect, it } from "vitest";
import { buildAuthorizeUrl } from "../../scripts/smoke/shared/oauth-authorize-url.js";

describe("buildAuthorizeUrl", () => {
  it("builds HubSpot's authorize URL with client id, redirect uri and space-joined scopes", () => {
    const url = buildAuthorizeUrl({
      clientId: "client-123",
      redirectUri: "http://localhost:3000/oauth/callback",
      scopes: ["oauth", "crm.objects.contacts.read"],
    });

    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe("https://app.hubspot.com/oauth/authorize");
    expect(parsed.searchParams.get("client_id")).toBe("client-123");
    expect(parsed.searchParams.get("redirect_uri")).toBe("http://localhost:3000/oauth/callback");
    expect(parsed.searchParams.get("scope")).toBe("oauth crm.objects.contacts.read");
  });

  it("uses HUBSPOT_INSTALL_URL verbatim when given, ignoring the other params", () => {
    const url = buildAuthorizeUrl({
      clientId: "client-123",
      redirectUri: "http://localhost:3000/oauth/callback",
      scopes: ["oauth"],
      installUrlOverride: "https://app.hubspot.com/oauth/authorize?client_id=xyz&scope=something",
    });

    expect(url).toBe("https://app.hubspot.com/oauth/authorize?client_id=xyz&scope=something");
  });
});
