const root = document.querySelector("[data-meta-app-id]");
const button = document.querySelector("#connect");
const status = document.querySelector("#signup-status");
const messages = {
  session_required: "Sua sessão expirou. Volte à instalação e conecte a HubSpot.",
  payment_required: "Abra sua conta no ZapSpot para concluir a assinatura.",
  phone_in_use: "Este número já está associado a uma conexão do ZapSpot.",
  number_already_connected: "Este portal já tem um número. Escolha o mesmo número para reconectar.",
  incomplete: "A Meta não retornou um número verificável. Abra a configuração para tentar novamente.",
  previous_settings: "A Meta reaproveitou uma autorização anterior sem mostrar o número. Abra a configuração de novo e escolha \"Editar configurações\" na janela da Meta.",
  unsupported: "Escolha um número para a API do WhatsApp na configuração da Meta.",
  canceled: "Configuração cancelada. Você pode tentar novamente.",
  unavailable: "A configuração da Meta não carregou. Recarregue a página para tentar novamente.",
  meta_failed: "A conexão não foi concluída. Abra a configuração da Meta para tentar novamente.",
};
let attempt;

function finish(key) {
  window.clearTimeout(attempt?.timeout);
  attempt = undefined;
  status.textContent = messages[key] || messages.meta_failed;
  button.disabled = !window.FB;
}

async function submit() {
  if (!attempt?.code || !attempt.signup || attempt.submitted) return;
  attempt.submitted = true;
  window.clearTimeout(attempt.timeout);
  status.textContent = "Conectando o número…";
  try {
    const response = await fetch("/onboarding/whatsapp", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ZapSpot-Signup-Session": root.dataset.signupSession },
      body: JSON.stringify({ code: attempt.code, ...attempt.signup }),
    });
    if (response.ok) {
      window.location.assign(response.headers.get("X-ZapSpot-Next") === "/onboarding/inbox"
        ? "/onboarding/inbox" : "/onboarding");
    }
    else finish((await response.json()).error);
  } catch {
    finish("meta_failed");
  }
}

window.addEventListener("message", event => {
  if (!attempt || attempt.submitted || !["https://www.facebook.com", "https://web.facebook.com"].includes(event.origin)) return;
  let payload;
  try {
    payload = JSON.parse(event.data);
  } catch {
    return;
  }
  if (payload?.type !== "WA_EMBEDDED_SIGNUP") return;
  if (payload.event === "CANCEL") return finish("canceled");
  if (payload.event === "ERROR") return finish("meta_failed");
  if (payload.event !== "FINISH" || payload.data?.is_on_biz_app) return finish("unsupported");
  const ids = payload.data?.messaging_account_ids;
  const signup = {
    wabaId: Array.isArray(ids) && ids.length === 1 ? ids[0] : undefined,
    phoneNumberId: payload.data?.phone_number_id,
    businessId: payload.data?.business_id,
  };
  if (!Object.values(signup).every(id => typeof id === "string" && /^[1-9]\d{0,29}$/.test(id))) {
    return finish("incomplete");
  }
  attempt.signup = signup;
  void submit();
});

window.fbAsyncInit = () => {
  window.FB.init({ appId: root.dataset.metaAppId, xfbml: false, version: root.dataset.graphVersion });
  button.disabled = false;
  status.textContent = "";
};

button.addEventListener("click", () => {
  if (attempt || !window.FB) return;
  const started = { timeout: window.setTimeout(() => finish("incomplete"), 15 * 60 * 1000) };
  attempt = started;
  button.disabled = true;
  status.textContent = "Conclua a configuração na janela da Meta.";
  try {
    window.FB.login(response => {
      if (attempt !== started || attempt.submitted) return;
      const code = response?.authResponse?.code;
      if (!code) return finish("canceled");
      attempt.code = code;
      // "Continue as…" on a previous grant returns a code without the WA_EMBEDDED_SIGNUP FINISH message.
      if (!attempt.signup) {
        window.clearTimeout(attempt.timeout);
        attempt.timeout = window.setTimeout(() => finish("previous_settings"), 10 * 1000);
      }
      void submit();
    }, {
      config_id: root.dataset.configId,
      response_type: "code",
      override_default_response_type: true,
      extras: { version: "v5", features: [{ name: "whatsapp_business_app_onboarding", enabled: false }] },
    });
  } catch {
    finish("unavailable");
  }
});

const sdk = document.createElement("script");
sdk.src = "https://connect.facebook.net/en_US/sdk.js";
sdk.async = true;
sdk.addEventListener("error", () => finish("unavailable"));
document.head.append(sdk);
