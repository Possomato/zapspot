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
let crmSaving = false;
let activeCrmEditor;

const crmTitles = { contacts: "Contato", deals: "Negócios", leads: "Leads", companies: "Empresa" };
const recordQuery = new URLSearchParams(location.search);
const recordParam = recordQuery.get("registro");
const recordType = new Map([["contato", "contacts"], ["negocio", "deals"], ["lead", "leads"], ["empresa", "companies"]])
  .get(recordParam) || recordParam;
const recordContact = recordQuery.get("contato");

function crmProperties(fields) {
  const properties = node("dl", "", "crm-properties");
  for (const field of fields) {
    const item = node("div");
    const detail = node("dd");
    detail.append(node("span", field.display || "—", field.role === "stage" && field.display ? "crm-status" : undefined));
    item.append(node("dt", field.label), detail);
    properties.append(item);
  }
  return properties;
}

function crmButton(text, click, className = "quiet") {
  const button = node("button", text, className);
  button.type = "button";
  button.addEventListener("click", click);
  return button;
}

function crmRecord(type, record) {
  const article = node("article", "", "crm-item");
  const title = node("h3");
  const href = demoSession
    ? "/inbox?" + new URLSearchParams({ registro: type, contato: selected, id: record.id })
    : record.crmUrl;
  if (href) {
    const link = node("a", record.name || "#" + record.id, "crm-record-link");
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener";
    title.append(link);
  } else title.textContent = record.name || "#" + record.id;
  const properties = crmProperties(record.fields);
  article.append(title, properties);
  if (record.fields.some((field) => field.editable)) {
    const edit = crmButton("Editar", () => {
      if (crmSaving || !confirmDiscardCrm()) return;
      activeCrmEditor?.close(false);
      const editor = crmEditor(type, record, () => {
        if (confirmDiscardCrm()) activeCrmEditor.close(true);
      });
      activeCrmEditor = { isDirty: editor.isDirty, close: (focus) => {
        clearCrmEditor();
        editor.form.replaceWith(properties, edit);
        if (focus) edit.focus();
      } };
      window.addEventListener("beforeunload", protectCrmDraft);
      properties.replaceWith(editor.form);
      edit.remove();
      editor.form.querySelector("input, select")?.focus();
    });
    article.append(edit);
  }
  return article;
}

function crmEditor(type, record, close) {
  const form = node("form", "", "crm-form");
  const controls = new Map();
  const pipeline = record.fields.find((field) => field.role === "pipeline");
  for (const field of record.fields) {
    if (!field.editable) {
      form.append(crmProperties([field]));
      continue;
    }
    const label = node("label", field.label + (field.input === "datetime" ? " (UTC)" : ""));
    const control = node(field.input === "select" ? "select" : "input");
    if (field.input !== "select") {
      control.type = field.input === "datetime" ? "datetime-local" : field.input;
      if (field.input === "number") control.step = "any";
      if (field.input === "date" || field.input === "datetime") {
        const parsed = parseCrmDate(field.value);
        control.value = parsed
          ? parsed.toISOString().slice(0, field.input === "date" ? 10 : 19) : "";
        if (field.input === "datetime") control.step = "1";
      } else control.value = field.value ?? "";
    }
    label.append(control);
    form.append(label);
    controls.set(field.key, { field, control, originalInput: control.value });
  }
  function fillOptions(field, control, initial) {
    const pipelineValue = controls.get(pipeline?.key)?.control.value ?? pipeline?.value;
    const choices = field.options.filter((choice) => field.role !== "stage" || choice.pipeline === pipelineValue);
    const currentValue = initial ? field.value ?? "" : control.value;
    const options = choices.map(({ value, label }) => new Option(label, value));
    if (field.role) {
      const currentIsValid = choices.some(({ value }) => value === currentValue);
      if (!currentIsValid) {
        const current = new Option(initial && field.display ? field.display : "Selecione", currentValue && initial ? currentValue : "");
        current.disabled = true;
        options.unshift(current);
      }
    } else {
      const choice = new Option("—", "");
      if (field.key === "lifecyclestage" && field.value) choice.disabled = true;
      options.unshift(choice);
      if (field.value && !choices.some(({ value }) => value === field.value)) {
        options.push(new Option(field.display || field.value, field.value));
      }
    }
    control.replaceChildren(...options);
    control.value = options.some(({ value }) => value === currentValue) ? currentValue : "";
  }
  for (const entry of controls.values()) {
    if (entry.field.input === "select") fillOptions(entry.field, entry.control, true);
    entry.originalInput = entry.control.value;
  }
  const stage = [...controls.values()].find(({ field }) => field.role === "stage");
  controls.get(pipeline?.key)?.control.addEventListener("change", () => {
    if (stage) fillOptions(stage.field, stage.control, false);
  });

  const isDirty = () => [...controls.values()].some(({ control, originalInput }) => control.value !== originalInput);
  const actions = node("div", "", "crm-actions");
  const submit = node("button", "Salvar");
  submit.type = "submit";
  const cancel = crmButton("Cancelar", close);
  actions.append(submit, cancel);
  const feedback = node("p", "", "crm-feedback");
  feedback.setAttribute("role", "status");
  form.append(actions, feedback);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (crmSaving || !selected) return;
    const changes = {};
    const original = {};
    for (const { field, control, originalInput } of controls.values()) {
      if (control.value === originalInput) continue;
      changes[field.key] = field.input === "datetime" && control.value
        ? new Date(control.value + "Z").toISOString() : control.value;
      original[field.key] = field.value;
    }
    if (!Object.keys(changes).length) {
      feedback.textContent = "Nenhuma alteração para salvar.";
      return;
    }
    const id = selected;
    const epoch = threadEpoch;
    setCrmSaving(true);
    for (const { control } of controls.values()) control.disabled = true;
    submit.disabled = true;
    cancel.disabled = true;
    form.setAttribute("aria-busy", "true");
    feedback.textContent = "Salvando…";
    try {
      await api(endpoint(id) + "/crm/" + type + "/" + encodeURIComponent(record.id), "PATCH", { changes, original });
      if (epoch !== threadEpoch) return;
      await loadCrm("Alterações salvas.");
    } catch (error) {
      if (epoch !== threadEpoch) return;
      if (error.code === 401) { signedOut(); return; }
      feedback.textContent = {
        crm_conflict: "Este registro mudou na HubSpot. Recarregue os dados antes de editar de novo.",
        invalid_property: "Confira se os valores e a etapa são permitidos para este registro.",
        lifecycle_forward_only: "O ciclo de vida só pode avançar no Inbox.",
        crm_scope_unavailable: "A edição exige permissão na HubSpot. Consulte o administrador da instalação.",
        crm_rejected: "A HubSpot recusou a alteração. Confira as regras e os valores do registro.",
        not_found: "Este registro não está mais disponível nesta conversa.",
        forbidden: "Você não tem mais acesso a esta conversa.",
      }[error.label] || "Não foi possível confirmar o salvamento. Recarregue os dados antes de tentar novamente.";
    } finally {
      if (epoch === threadEpoch) {
        setCrmSaving(false);
        for (const { control } of controls.values()) control.disabled = false;
        submit.disabled = false;
        cancel.disabled = false;
        form.removeAttribute("aria-busy");
      }
    }
  });
  return { form, isDirty };
}

function confirmDiscardCrm() {
  return !activeCrmEditor?.isDirty() || window.confirm("Descartar as alterações do CRM que ainda não foram salvas?");
}

function protectCrmDraft(event) {
  if (!crmSaving && !activeCrmEditor?.isDirty()) return;
  event.preventDefault();
  event.returnValue = "";
}

function clearCrmEditor() {
  activeCrmEditor = undefined;
  window.removeEventListener("beforeunload", protectCrmDraft);
}

function parseCrmDate(value) {
  if (!value) return undefined;
  const parsed = new Date(/^\d{11,}$/.test(value) ? Number(value) : value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

function setCrmSaving(saving) {
  crmSaving = saving;
  byId("sign-out").disabled = saving;
  byId("return").disabled = saving;
  for (const row of byId("conversations").querySelectorAll("button")) row.disabled = saving;
}

function crmCard(type, group, open) {
  const card = node("details", "", "crm-card");
  card.dataset.crmType = type;
  card.open = open ?? (group.records.length > 0 || Boolean(group.nextAfter) || group.state !== "ready");
  const header = node("summary");
  header.append(node("span", crmTitles[type]), node("span", "", "crm-chevron"));
  const content = node("div", "", "crm-card-content");
  const messages = {
    unavailable: type === "leads" ? "Leads indisponíveis. Confira o plano e a autorização do app HubSpot."
      : "Acesso indisponível. Confira a autorização do app HubSpot.",
    error: "Não foi possível consultar estes registros.",
  };
  if (group.state !== "ready") content.append(node("p", messages[group.state], "crm-empty"));
  else if (!group.records.length && !group.partial && !group.nextAfter) {
    content.append(node("p", type === "contacts" ? "Contato indisponível." : "Nenhum registro associado.", "crm-empty"));
  }
  for (const record of group.records) content.append(crmRecord(type, record));
  if (group.partial) content.append(node("p", "Alguns registros ou campos não puderam ser consultados.", "crm-empty"));
  if (group.nextAfter) {
    const cursors = new Set();
    const more = crmButton("Carregar mais", async () => {
      if (crmSaving || !selected) return;
      const epoch = threadEpoch;
      more.disabled = true;
      const errorLine = node("p", "", "crm-feedback");
      errorLine.setAttribute("role", "status");
      content.querySelector(".crm-page-feedback")?.remove();
      errorLine.classList.add("crm-page-feedback");
      content.append(errorLine);
      try {
        const cursor = group.nextAfter;
        const query = new URLSearchParams({ objectType: type, after: cursor });
        const page = (await api(endpoint() + "/crm?" + query))[type];
        if (epoch !== threadEpoch || !card.isConnected) return;
        if (page.state !== "ready") throw new Error("CRM page unavailable");
        const existingIds = new Set(group.records.map(({ id }) => id));
        const additional = page.records.filter(({ id }) => !existingIds.has(id));
        for (const record of additional) more.before(crmRecord(type, record));
        if (page.partial && !group.partial) more.before(node("p", "Alguns registros ou campos não puderam ser consultados.", "crm-empty"));
        group.records.push(...additional);
        group.partial ||= page.partial;
        cursors.add(cursor);
        const repeated = cursors.has(page.nextAfter);
        group.nextAfter = repeated ? undefined : page.nextAfter;
        if (!group.nextAfter) more.remove();
        if (repeated) {
          errorLine.textContent = "A paginação retornou uma página já consultada. Recarregue os dados.";
        } else {
          errorLine.remove();
          if (!group.nextAfter && !group.partial && !group.records.length) {
            content.append(node("p", "Nenhum registro associado.", "crm-empty"));
          }
        }
      } catch (error) {
        if (epoch !== threadEpoch || !card.isConnected) return;
        if (error.code === 401) signedOut();
        else errorLine.textContent = "Não foi possível carregar a próxima página.";
      } finally {
        more.disabled = false;
      }
    });
    content.append(more);
  }
  card.append(header, content);
  return card;
}

async function loadCrm(success = "") {
  if (!selected) return;
  const epoch = threadEpoch;
  const id = selected;
  const panel = byId("crm-records");
  const open = new Map([...panel.querySelectorAll("details")].map((card) => [card.dataset.crmType, card.open]));
  clearCrmEditor();
  panel.replaceChildren(node("p", "Carregando dados do CRM…", "crm-empty"));
  try {
    const groups = await api(endpoint(id) + "/crm");
    if (epoch !== threadEpoch) return;
    panel.replaceChildren();
    if (success) {
      const notice = node("p", success, "crm-feedback");
      notice.setAttribute("role", "status");
      panel.append(notice);
    }
    for (const type of Object.keys(crmTitles)) {
      panel.append(crmCard(type, groups[type] || { state: "error", records: [] }, open.get(type)));
    }
  } catch (error) {
    if (epoch !== threadEpoch) return;
    if (error.code === 401) { signedOut(); return; }
    panel.replaceChildren(node("p", success ? "Alterações salvas. Não foi possível recarregar os dados do CRM."
      : "Não foi possível carregar os dados do CRM.", "crm-empty"));
  } finally {
    if (epoch === threadEpoch) {
      panel.append(crmButton("Recarregar dados", () => {
        if (!crmSaving && confirmDiscardCrm()) void loadCrm();
      }));
    }
  }
}

async function showDemoRecord() {
  show("record-page", true);
  copy("record-title", "Registro indisponível");
  byId("record-properties").replaceChildren();
  if (!demoSession || !Object.hasOwn(crmTitles, recordType) || !recordContact) return;
  const id = recordQuery.get("id");
  const path = endpoint(recordContact) + "/crm";
  let group = (await api(path))[recordType];
  const seen = new Set();
  let record = id ? group?.records.find((item) => item.id === id) : group?.records[0];
  while (!record && group?.nextAfter && !seen.has(group.nextAfter) && authenticated) {
    seen.add(group.nextAfter);
    const query = new URLSearchParams({ objectType: recordType, after: group.nextAfter });
    group = (await api(path + "?" + query))[recordType];
    record = group?.records.find((item) => item.id === id);
  }
  if (!authenticated) return;
  if (!record) return;
  document.title = record.name + " · ZapSpot";
  copy("record-type", crmTitles[recordType]);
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
  if (response.status === 204) return;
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
    row.disabled = crmSaving;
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
  clearCrmEditor();
  setCrmSaving(false);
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
  if (sending || crmSaving || selected === id || !confirmDiscardCrm()) return;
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
  show("crm-demo", demoSession);
  void loadCrm();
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
  if (crmSaving || !confirmDiscardCrm()) return;
  try {
    await api("/session", "DELETE");
    signedOut();
  } catch (error) {
    fail(error, "list-error", "Não foi possível encerrar a sessão.");
  }
});
byId("search").addEventListener("input", renderList);
byId("refresh").addEventListener("click", () => loadList(true));
byId("return").addEventListener("click", () => {
  if (!sending && !crmSaving && confirmDiscardCrm()) {
    resetThread();
    renderList();
  }
});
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
