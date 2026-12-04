import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { registerZapSpotSite } from "../../src/routes/zapspot-site.js";

describe("ZapSpot site onboarding", () => {
  it("shows the product, simulates checkout and identifies the demo as a simulation", async () => {
    const app = Fastify();
    registerZapSpotSite(app);
    try {
      expect((await app.inject("/")).body).toContain("O WhatsApp da sua equipe");
      expect((await app.inject("/site/styles.css")).headers["content-type"]).toContain("text/css");
      expect((await app.inject("/checkout")).body).toContain("R$ 0,00");
      const checkout = await app.inject({
        method: "POST", url: "/checkout/simular", headers: { "content-type": "text/plain" }, payload: "",
      });
      expect(checkout.statusCode).toBe(303);
      expect(checkout.headers.location).toBe("/onboarding?checkout=simulado");
      expect((await app.inject(checkout.headers.location!)).body).toContain("Simular instalação");
      expect((await app.inject("/onboarding/demo")).body).toContain("Autorização simulada");
    } finally {
      await app.close();
    }
  });

  it("rejects a forged callback and displays the verified portal after authorization", async () => {
    const app = Fastify();
    const install = vi.fn(async () => "52159134");
    registerZapSpotSite(app, {
      clientId: "test-app", redirectUri: "https://zapspot.example/oauth/callback",
      signingSecret: "test-secret", scopes: ["oauth"], install,
      status: async () => ({ whatsapp: false }),
    });
    try {
      const forged = await app.inject("/oauth/callback?code=fake&state=fake");
      expect(forged.headers.location).toBe("/onboarding?result=erro");
      expect(install).not.toHaveBeenCalled();
      const start = await app.inject("/oauth/install");
      const destination = new URL(start.headers.location!);
      expect(destination.origin).toBe("https://app.hubspot.com");
      const stateCookie = start.cookies[0]!;
      expect(stateCookie.name).toBe("__Host-zapspot-state");
      expect(stateCookie.httpOnly).toBe(true);
      expect(stateCookie.secure).toBe(true);
      const callback = await app.inject({
        url: `/oauth/callback?code=valid&state=${destination.searchParams.get("state")}`,
        cookies: { [stateCookie.name]: stateCookie.value },
      });
      expect(install).toHaveBeenCalledWith("valid");
      const session = callback.cookies.find(item => item.name === "__Host-zapspot-onboarding")!;
      const complete = await app.inject({ url: "/onboarding", cookies: { [session.name]: session.value } });
      expect(complete.body).toContain("Conta conectada.");
      expect(complete.body).toContain("O número de WhatsApp ainda precisa ser conectado");
      expect(complete.body).toContain("app.hubspot.com/contacts/52159134/objects/0-1");
    } finally {
      await app.close();
    }
  });
});
