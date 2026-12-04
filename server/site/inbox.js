const byId = (id) => document.getElementById(id);
const show = (id, visible) => { byId(id).hidden = !visible; };
const copy = (id, value) => {
  const element = byId(id);
  if (element.textContent !== value) element.textContent = value;
};
const node = (tag, text, className) => {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
};
const date = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const historyRefreshPending = "Atualização pendente. Exibindo o último histórico disponível.";
const status = {
  sent: "Enviado", queued: "Na fila", delivered: "Entregue", read: "Lido", played: "Ouvido", failed: "Falhou",
  window_closed: "A janela de atendimento fechou. Envie um modelo ou aguarde uma resposta.",
  no_conversation: "O contato não tem uma conversa disponível.",
  consent_missing: "O contato precisa ter consentimento de WhatsApp registrado.",
  template_changed: "O modelo mudou. Abra a lista novamente para revisar.",
  template_unavailable: "O modelo está indisponível.",
  unsupported_audio: "Não foi possível preparar esta gravação.",
  invalid_audio: "Gravação inválida ou maior que 512 KB.",
  temporarily_unavailable: "Serviço indisponível. Tente novamente.",
  conflict: "O envio não pôde ser repetido. Confira o histórico.",
  forbidden: "Você não tem mais acesso a esta conversa.",
};
let conversations = new Map();
let selected;
let current;
let nextAfter;
let nextCursor;
let templateAfter;
let preview;
let recorder;
let acquiring = false;
let timer;
let recordingEpoch = 0;
let sending = false;
let listLoading = false;
let listEpoch = 0;
let listPages = 0;
let threadLoading = false;
let threadEpoch = 0;
let authenticated = false;
const messages = new Map();
let lastSignature = "";
let request;
const drafts = new Map();

let demoSession = false;
let crmSignature = "";

const demoRecords = {
  "101": { phone: "+55 11 90000-0101", email: "marina@example.com", owner: "Ana Ribeiro", lifecycle: "Oportunidade",
    deal: { name: "Consultoria de documentação", stage: "Proposta enviada", pipeline: "Comercial", amount: "R$ 2.400,00", close: "18/12/2026" },
    lead: { name: "Marina Costa · WhatsApp", stage: "Qualificado", source: "WhatsApp" },
    company: { name: "Costa Consultoria", domain: "costa.example.com" } },
  "102": { phone: "+55 11 90000-0102", email: "bruno@example.com", owner: "Ana Ribeiro", lifecycle: "Lead",
    lead: { name: "Bruno Almeida · WhatsApp", stage: "Em contato", source: "WhatsApp" } },
  "103": { phone: "+55 11 90000-0103", email: "camila@example.com", owner: "Ana Ribeiro", lifecycle: "Cliente",
    deal: { name: "Análise documental", stage: "Fechado ganho", pipeline: "Comercial", amount: "R$ 1.200,00", close: "02/12/2026" } },
  "104": { phone: "+55 11 90000-0104", email: "diego@example.com", owner: "Ana Ribeiro", lifecycle: "Lead",
    lead: { name: "Diego Martins · WhatsApp", stage: "Novo", source: "Formulário" } },
};

const recordQuery = new URLSearchParams(location.search);
const recordType = recordQuery.get("registro");
const recordContact = recordQuery.get("contato");

function crmProperties(fields) {
  const properties = node("dl", "", "crm-properties");
  for (const [label, value, badge] of fields) {
    const item = node("div");
    const detail = node("dd");
    detail.append(node("span", value || "—", badge && value ? "crm-status" : undefined));
    item.append(node("dt", label), detail);
    properties.append(item);
  }
  return properties;
}

function crmCard(record, href) {
  const card = node("details", "", "crm-card");
  card.open = Boolean(record.name);
  const header = node("summary");
  header.append(node("span", record.title), node("span", "", "crm-chevron"));
  card.append(header);
  const content = node("div", "", "crm-card-content");
  if (record.name) {
    const title = node("h3");
    if (href) {
      const link = node("a", record.name, "crm-record-link");
      link.href = href;
      link.target = "_blank";
      link.rel = "noopener";
      title.append(link);
    } else title.textContent = record.name;
    content.append(title, crmProperties(record.fields));
  } else {
    content.append(node("p", record.empty, "crm-empty"));
  }
  card.append(content);
  return card;
}

function crmRecords(id, name, phone) {
  const demo = demoSession && Object.hasOwn(demoRecords, id) ? demoRecords[id] : undefined;
  const { deal, lead, company } = demo ?? {};
  const unavailable = "Dados ainda não disponíveis no ZapSpot.";
  return [
    { type: "contato", title: "Contato", name, fields: [
      ["Telefone", phone || demo?.phone], ["E-mail", demo?.email],
      ["Proprietário", demo?.owner], ["Ciclo de vida", demo?.lifecycle, true],
    ] },
    { type: "negocio", title: "Negócios", name: deal?.name, detailsTitle: "Negócio", fields: [
      ["Etapa", deal?.stage, true], ["Pipeline", deal?.pipeline], ["Valor", deal?.amount], ["Fechamento", deal?.close],
    ], empty: demoSession ? "Nenhum negócio associado." : unavailable },
    { type: "lead", title: "Leads", name: lead?.name, detailsTitle: "Lead",
      fields: [["Etapa", lead?.stage, true], ["Origem", lead?.source]], empty: demoSession ? "Nenhum lead associado." : unavailable },
    { type: "empresa", title: "Empresa", name: company?.name,
      fields: [["Domínio", company?.domain]], empty: demoSession ? "Nenhuma empresa associada." : unavailable },
  ];
}

function renderCrm(id, name, phone, contactUrl) {
  const signature = JSON.stringify([id, name, phone, demoSession, contactUrl]);
  if (signature === crmSignature) return;
  crmSignature = signature;
  show("crm-demo", demoSession);
  byId("crm-records").replaceChildren(...crmRecords(id, name, phone).map((record) => {
    const href = demoSession
      ? "/inbox?" + new URLSearchParams({ registro: record.type, contato: id })
      : record.type === "contato" ? contactUrl : undefined;
    return crmCard(record, href);
  }));
}

async function showDemoRecord() {
  show("record-page", true);
  copy("record-title", "Registro indisponível");
  byId("record-properties").replaceChildren();
  if (!demoSession || !Object.hasOwn(demoRecords, recordContact)) return;
  const data = await api(endpoint(recordContact));
  const record = crmRecords(recordContact, data.contactName || "Contato", data.crmPhone)
    .find((entry) => entry.type === recordType && entry.name);
  if (!record) return;
  document.title = record.name + " · ZapSpot";
  copy("record-type", record.detailsTitle || record.title);
  copy("record-title", record.name);
  byId("record-properties").append(crmProperties(record.fields));
}

function toggleCrm(open) {
  byId("workspace").classList.toggle("crm-open", open);
  byId("show-crm").setAttribute("aria-expanded", String(open));
}

function fail(error, target, fallback) {
  if (error.code === 401) {
    signedOut();
    return;
  }
  copy(target, status[error.label] || fallback);
}

async function api(path, method = "GET", body) {
  const response = await fetch("/api/inbox" + path, {
    method,
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch((error) => {
    if (response.ok) throw error;
    return {};
  });
  if (!response.ok) throw Object.assign(new Error(data.status || data.error), {
    code: response.status, label: data.status || data.error,
  });
  return data;
}

async function session() {
  try {
    const info = await api("/session");
    authenticated = true;
    demoSession = Boolean(info.demo);
    show("workspace", !recordType);
    show("sign-out", true);
    show("login", false);
    show("environment", info.demo);
    if (recordType) await showDemoRecord();
    else await loadList(true);
  } catch (error) {
    signedOut();
    if (error.code !== 401) copy("login-error", "Não foi possível conectar ao Inbox.");
  }
}

function signedOut() {
  authenticated = false;
  listEpoch++;
  listLoading = false;
  resetThread();
  conversations.clear();
  drafts.clear();
  nextAfter = null;
  listPages = 0;
  copy("list-error", "");
  renderList();
  show("workspace", false);
  show("record-page", false);
  byId("record-properties").replaceChildren();
  document.title = "Inbox · ZapSpot";
  show("sign-out", false);
  show("environment", false);
  show("login", true);
}

function renderList() {
  const list = byId("conversations");
  const scrollTop = list.scrollTop;
  const focusedConversation = document.activeElement?.dataset?.conversationId;
  const query = byId("search").value.trim().toLocaleLowerCase("pt-BR");
  const filtered = [...conversations.values()]
    .filter((item) => [item.name, item.phone, item.preview].some((value) =>
      value?.toLocaleLowerCase("pt-BR").includes(query)))
    .sort((a, b) => (b.lastAt || "").localeCompare(a.lastAt || ""));
  const elements = filtered.map((item) => {
    const row = node("button", "", "thread-button");
    row.type = "button";
    row.dataset.conversationId = item.id;
    if (selected === item.id) row.setAttribute("aria-current", "true");
    const initials = item.name.split(/\s+/).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
    const summary = node("span", "", "thread-copy");
    summary.append(node("strong", item.name, "thread-name"), node("span", item.preview || "Sem mensagens", "thread-snippet"));
    row.append(node("span", initials, "avatar"), summary, node("time", item.lastAt && date.format(new Date(item.lastAt))));
    row.addEventListener("click", () => openConversation(item.id));
    return row;
  });
  list.replaceChildren(...elements);
  list.scrollTop = scrollTop;
  if (focusedConversation) {
    elements.find((row) => row.dataset.conversationId === focusedConversation)?.focus({ preventScroll: true });
  }
  show("more-conversations", Boolean(nextAfter));
}

async function loadList(refresh = false, background = false) {
  if (listLoading || !authenticated) return;
  listLoading = true;
  const epoch = listEpoch;
  if (!background) byId("more-conversations").disabled = true;
  try {
    let after = refresh ? null : nextAfter;
    const pagesToRead = refresh ? Math.max(1, listPages) : 1;
    const updated = refresh ? new Map() : new Map(conversations);
    let pagesRead = 0;
    do {
      const page = await api("/conversations" + (after ? "?after=" + encodeURIComponent(after) : ""));
      if (epoch !== listEpoch) return;
      for (const item of page.items) updated.set(item.id, item);
      after = page.nextAfter;
      pagesRead++;
    } while (after && pagesRead < pagesToRead);
    const changed = nextAfter !== after || JSON.stringify([...conversations.values()]) !== JSON.stringify([...updated.values()]);
    conversations = updated;
    listPages = refresh ? pagesRead : listPages + pagesRead;
    nextAfter = after;
    if (changed) renderList();
    copy("list-error", conversations.size ? "" : nextAfter
      ? "Há mais conversas para consultar." : "Nenhuma conversa na sua carteira.");
  } catch (error) {
    if (epoch !== listEpoch) return;
    fail(error, "list-error", conversations.size
      ? "Atualização pendente. Exibindo a última lista disponível." : "Não foi possível carregar sua carteira.");
  } finally {
    if (epoch === listEpoch) {
      listLoading = false;
      if (!background) byId("more-conversations").disabled = false;
    }
  }
}

function syncControls() {
  const recording = recorder?.state === "recording";
  byId("record").dataset.recording = String(Boolean(recording));
  copy("record-label", recording ? "Parar gravação" : preview ? "Regravar" : "Gravar áudio");
  byId("record").disabled = sending || acquiring || (!recording && (!current?.windowOpen || !current?.canRecord));
  byId("message").disabled = !current?.windowOpen || sending;
  byId("templates").disabled = sending || recording || acquiring || !current?.canTemplate;
  byId("discard").disabled = sending;
  byId("send").disabled = sending || recording || acquiring || !current?.windowOpen ||
    (!preview && !byId("message").value.trim());
  copy("send", sending ? "Enviando…" : preview ? "Enviar áudio" : "Enviar");
}

function clearPreview() {
  if (preview) URL.revokeObjectURL(preview.url);
  preview = undefined;
  byId("preview-player").removeAttribute("src");
  show("audio-preview", false);
}

function cancelRecording() {
  recordingEpoch++;
  acquiring = false;
  clearTimeout(timer);
  if (recorder) {
    const active = recorder;
    recorder = undefined;
    if (active.state === "recording") active.stop();
    active.stream.getTracks().forEach((track) => track.stop());
  }
  clearPreview();
}

function resetThread() {
  threadEpoch++;
  selected = undefined;
  current = undefined;
  request = undefined;
  threadLoading = false;
  messages.clear();
  lastSignature = "";
  nextCursor = null;
  byId("messages").replaceChildren();
  byId("crm-records").replaceChildren();
  crmSignature = "";
  byId("crm").removeAttribute("href");
  for (const field of ["contact", "contact-phone", "window", "feedback", "template-feedback"]) copy(field, "");
  byId("message").value = "";
  byId("template-list").replaceChildren();
  cancelRecording();
  if (byId("template-dialog").open) byId("template-dialog").close();
  byId("workspace").classList.remove("thread-selected");
  toggleCrm(false);
  show("crm-panel", false);
  show("conversation", false);
  show("empty", true);
}

async function openConversation(id) {
  if (sending || selected === id) return;
  resetThread();
  selected = id;
  byId("message").value = drafts.get(id) || "";
  copy("contact", conversations.get(id)?.name ?? "Conversa");
  copy("contact-phone", conversations.get(id)?.phone ?? "");
  show("crm", false);
  show("older", false);
  byId("workspace").classList.add("thread-selected");
  show("empty", false);
  show("conversation", true);
  renderCrm(id, conversations.get(id)?.name ?? "Contato", conversations.get(id)?.phone);
  show("crm-panel", true);
  renderList();
  syncControls();
  await loadHistory();
}

function endpoint(id = selected) {
  return "/conversations/" + encodeURIComponent(id);
}

function renderHistory(id, older) {
  const history = byId("history");
  const bottom = history.scrollHeight - history.scrollTop - history.clientHeight < 120;
  const height = history.scrollHeight;
  const entries = [...messages.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const signature = JSON.stringify(entries);
  if (signature === lastSignature) return;
  lastSignature = signature;
  byId("messages").replaceChildren(...entries.map((message) => {
    const out = message.direction === "outbound";
    const bubble = node("article", "", out ? "bubble out" : "bubble");
    if (message.text) bubble.append(node("p", message.text));
    const file = message.attachment;
    if (file) {
      const url = "/api/inbox" + endpoint(id) + "?attachment=" + encodeURIComponent(file.id);
      const attachment = node(file.kind === "audio" ? "audio" : file.kind === "image" ? "img" : "a");
      if (file.kind === "audio") {
        attachment.controls = true;
        attachment.preload = "none";
        attachment.src = url;
        attachment.setAttribute("aria-label", "Mensagem de áudio");
      } else if (file.kind === "image") {
        attachment.src = url;
        attachment.alt = file.filename || "Imagem enviada";
      } else {
        attachment.href = url;
        attachment.textContent = file.filename || "Baixar anexo";
        attachment.download = "";
      }
      bubble.append(attachment);
    }
    bubble.append(node("time", date.format(new Date(message.createdAt)) +
      (out && status[message.status] ? " · " + status[message.status] : "")));
    return bubble;
  }));
  if (older) history.scrollTop += history.scrollHeight - height;
  else if (bottom) history.scrollTop = history.scrollHeight;
}

async function loadHistory(older = false, background = false) {
  const id = selected;
  if (!id || threadLoading) return;
  const epoch = threadEpoch;
  threadLoading = true;
  byId("older").disabled = true;
  try {
    const data = await api(endpoint(id) + (older ? "?cursor=" + nextCursor : ""));
    if (epoch !== threadEpoch) return;
    if (older || !current) nextCursor = data.nextCursor;
    current = data;
    for (const message of data.messages) messages.set(message.id, message);
    copy("contact", data.contactName || conversations.get(id)?.name || "Conversa");
    copy("contact-phone", data.crmPhone || conversations.get(id)?.phone || "");
    copy("window", data.windowOpen ? "Janela aberta" : "Apenas modelos");
    byId("window").dataset.open = String(data.windowOpen);
    if (data.crmUrl) byId("crm").href = data.crmUrl;
    show("crm", Boolean(data.crmUrl));
    renderCrm(id, byId("contact").textContent, byId("contact-phone").textContent, data.crmUrl);
    show("older", Boolean(nextCursor));
    const playing = [...byId("messages").querySelectorAll("audio")].some((audio) => !audio.paused);
    if (!background || !playing) renderHistory(id, older);
    if (byId("feedback").textContent === historyRefreshPending) copy("feedback", "");
    syncControls();
  } catch (error) {
    if (epoch !== threadEpoch) return;
    if (error.code === 403 || error.code === 404) {
      resetThread();
      conversations.delete(id);
      drafts.delete(id);
      renderList();
      fail(error, "list-error", "Conversa indisponível.");
    } else {
      fail(error, "feedback", current ? historyRefreshPending : "Não foi possível carregar o histórico.");
    }
  } finally {
    if (epoch === threadEpoch) {
      threadLoading = false;
      byId("older").disabled = false;
    }
  }
}

async function record() {
  if (recorder?.state === "recording") {
    recorder.stop();
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    copy("feedback", "Este navegador não permite gravar áudio aqui.");
    return;
  }
  const mimeType = ["audio/ogg;codecs=opus", "audio/webm;codecs=opus"].find((type) => MediaRecorder.isTypeSupported(type));
  if (!mimeType) {
    copy("feedback", "O navegador não suporta a gravação em Opus.");
    return;
  }
  const epoch = ++recordingEpoch;
  let stream;
  acquiring = true;
  syncControls();
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (epoch !== recordingEpoch) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    const active = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 48000 });
    const chunks = [];
    clearPreview();
    recorder = active;
    active.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    active.onerror = () => {
      if (epoch !== recordingEpoch) return;
      cancelRecording();
      copy("feedback", "A gravação falhou.");
      syncControls();
    };
    active.onstop = () => {
      stream.getTracks().forEach((track) => track.stop());
      if (epoch !== recordingEpoch) return;
      clearTimeout(timer);
      recorder = undefined;
      const audio = new Blob(chunks, { type: mimeType });
      if (audio.size && audio.size <= 524288) {
        preview = { audio, url: URL.createObjectURL(audio), format: mimeType.includes("webm") ? "webm" : "ogg",
          id: crypto.randomUUID() };
        byId("preview-player").src = preview.url;
        show("audio-preview", true);
        copy("feedback", "");
      } else copy("feedback", "Gravação vazia ou maior que 512 KB.");
      syncControls();
    };
    active.start();
    copy("feedback", "Gravando áudio. Limite de 60 segundos.");
    timer = setTimeout(() => { if (active.state === "recording") active.stop(); }, 60000);
  } catch {
    stream?.getTracks().forEach((track) => track.stop());
    if (epoch === recordingEpoch) copy("feedback", "O microfone não está disponível ou a permissão foi recusada.");
  } finally {
    if (epoch === recordingEpoch) {
      acquiring = false;
      syncControls();
    }
  }
}

async function submit(template) {
  if (!selected || sending) return;
  const id = selected;
  const fromRecording = !template && preview;
  const text = byId("message").value.trim();
  if (!template && (!current?.windowOpen || (!fromRecording && !text))) return;
  sending = true;
  syncControls();
  copy(template ? "template-feedback" : "feedback", "");
  try {
    const key = template ? JSON.stringify(template) : text;
    if (!request || request.key !== key) request = { key, id: crypto.randomUUID() };
    let body = template ? { requestId: request.id, template } : { requestId: request.id, text };
    if (fromRecording) {
      const bytes = new Uint8Array(await fromRecording.audio.arrayBuffer());
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      body = { requestId: fromRecording.id, audio: btoa(binary), format: fromRecording.format };
    }
    const result = await api(endpoint(id), "POST", body);
    if (selected !== id) return;
    request = undefined;
    if (template) byId("template-dialog").close();
    else if (fromRecording) clearPreview();
    else {
      byId("message").value = "";
      drafts.delete(id);
    }
    copy("feedback", result.status === "pending" ? "Envio na fila. Acompanhe pelo histórico." : "Mensagem enviada.");
    await loadHistory();
  } catch (error) {
    fail(error, template ? "template-feedback" : "feedback", "Não foi possível enviar. Confira o histórico antes de tentar novamente.");
  } finally {
    sending = false;
    syncControls();
    for (const button of byId("template-list").querySelectorAll("button[data-sendable=true]")) button.disabled = false;
  }
}

async function loadTemplates(after) {
  const id = selected;
  if (!id) return;
  byId("more-templates").disabled = true;
  try {
    const page = await api(endpoint(id) + "?templates=1" + (after ? "&after=" + encodeURIComponent(after) : ""));
    if (id !== selected) return;
    templateAfter = page.after;
    show("more-templates", Boolean(templateAfter));
    for (const { text, ...template } of page.templates) {
      const item = node("article", "", "template-option");
      const send = node("button", "Enviar modelo", "quiet");
      send.disabled = !page.canSend;
      send.dataset.sendable = String(page.canSend);
      send.addEventListener("click", () => {
        if (sending) return;
        for (const button of byId("template-list").querySelectorAll("button")) button.disabled = true;
        void submit(template);
      });
      item.append(node("p", text), send);
      byId("template-list").append(item);
    }
    copy("template-feedback", page.optedOut ? "O contato cancelou o consentimento." :
      !page.canSend ? "O envio depende do consentimento de WhatsApp do contato." :
      !page.templates.length && !after ? "Nenhum modelo disponível." : "");
  } catch (error) {
    if (id === selected) fail(error, "template-feedback", "Não foi possível carregar os modelos.");
  } finally {
    byId("more-templates").disabled = false;
  }
}

byId("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const fields = new FormData(event.currentTarget);
  const button = event.currentTarget.querySelector("button");
  button.disabled = true;
  copy("login-error", "");
  try {
    await api("/session", "POST", { userId: fields.get("userId").trim(), key: fields.get("key").trim() });
    byId("key").value = "";
    await session();
  } catch {
    copy("login-error", "Não foi possível entrar. Confira o ID e a chave.");
  } finally {
    button.disabled = false;
  }
});
byId("sign-out").addEventListener("click", async () => {
  try {
    await api("/session", "DELETE");
    signedOut();
  } catch (error) {
    fail(error, "list-error", "Não foi possível encerrar a sessão.");
  }
});
byId("search").addEventListener("input", renderList);
byId("refresh").addEventListener("click", () => loadList(true));
byId("return").addEventListener("click", () => { if (!sending) { resetThread(); renderList(); } });
byId("show-crm").addEventListener("click", () => {
  toggleCrm(true);
  byId("crm-title").focus();
});
byId("hide-crm").addEventListener("click", () => {
  toggleCrm(false);
  byId("show-crm").focus();
});
byId("more-conversations").addEventListener("click", () => loadList());
byId("older").addEventListener("click", () => loadHistory(true));
byId("message").addEventListener("input", () => { if (selected) drafts.set(selected, byId("message").value); syncControls(); });
byId("reply").addEventListener("submit", (event) => { event.preventDefault(); void submit(); });
byId("record").addEventListener("click", record);
byId("discard").addEventListener("click", () => { clearPreview(); syncControls(); });
byId("templates").addEventListener("click", () => {
  byId("template-list").replaceChildren();
  show("more-templates", false);
  copy("template-feedback", "");
  byId("template-dialog").showModal();
  void loadTemplates();
});
byId("close-templates").addEventListener("click", () => byId("template-dialog").close());
byId("more-templates").addEventListener("click", () => loadTemplates(templateAfter));
window.addEventListener("pagehide", cancelRecording);
setInterval(() => {
  if (authenticated && !document.hidden && !sending) void loadHistory(false, true);
}, 6000);
setInterval(() => {
  if (authenticated && !document.hidden && !recordType) void loadList(true, true);
}, 20000);
document.addEventListener("visibilitychange", () => {
  if (!authenticated || document.hidden || recordType) return;
  void loadList(true, true);
  if (!sending) void loadHistory(false, true);
});
void session();
