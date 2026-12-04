import { useEffect, useRef, useState } from "react";
import { Box, Button, Divider, Flex, Image, Select, Tag, Text, TextArea, Tile, hubspot, useExtensionActions } from "@hubspot/ui-extensions";
import { useRecordAssociationsCurrent } from "@hubspot/ui-extensions/crm";
import { FileInput } from "@hubspot/ui-extensions/experimental";
import config from "./contact-card-config.json";
import { WhatsAppTemplatePicker, type TemplateAttempt } from "./WhatsAppTemplatePicker";

type HistoryPage = {
  messages: {
    id: string; direction: "inbound" | "outbound"; status: string; text: string; createdAt: string;
    authorName?: string; attachment?: { kind: string; filename?: string; url: string };
  }[];
  contactName?: string;
  canUpload?: boolean;
  canUploadDirectly?: boolean;
  canUseTemplates?: boolean;
  nextCursor: string | null;
  windowOpenUntil: string | null;
  windowOpen: boolean;
};

type View = { loading: true } | { error: string } | { page: HistoryPage; stale?: true };

const historyUnavailable = "Histórico indisponível para este usuário ou contato.";

const visibleMessageLimit = 4;
// Renew links to older attachments before the five-minute grants expire.
const expandedHistoryRefreshMs = 4 * 60 * 1000;
const uploadPartBytes = 524288;
const uploadMaxBytes = 16000000;

function encodePart(part: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < part.length; offset += 16384) {
    binary += String.fromCharCode(...part.subarray(offset, offset + 16384));
  }
  return globalThis.btoa(binary);
}

const labels: Record<string, string> = {
  queued: "Envio em andamento", sent: "Aceita pela Meta", delivered: "Entregue", failed: "Falhou", read: "Lida",
};

type WhatsAppCardLocation = "crm.record.tab" | "crm.preview";

hubspot.extend<WhatsAppCardLocation>(({ context }) => {
  const { objectId, objectTypeId } = context.crm;
  const id = String(objectId);
  return objectTypeId === "0-1"
    ? <ContactHistory key={id} contactId={id} />
    : <AssociatedContactHistory key={`${objectTypeId}:${id}`} />;
});

function AssociatedContactHistory() {
  const { results, error, isLoading, pagination, refetch } = useRecordAssociationsCurrent({
    toObjectType: "0-1",
    properties: ["firstname", "lastname", "email"],
    pageSize: 25,
  });
  const [selection, setSelection] = useState<string>();
  const contacts = results.map(({ toObjectId, properties }) => {
    const value = String(toObjectId);
    const name = [properties.firstname, properties.lastname].filter(Boolean).join(" ");
    const label = [name, properties.email].filter(Boolean).join(" · ") || `Contato #${value}`;
    return { value, label };
  });
  const paginated = pagination.hasPreviousPage || pagination.hasNextPage;

  if (isLoading) return <Text>Carregando contatos associados…</Text>;
  if (error) return (
    <Flex direction="column" gap="small">
      <Text>Não foi possível carregar os contatos associados.</Text>
      <Button onClick={() => { void refetch(); }}>Tentar novamente</Button>
    </Flex>
  );
  if (!paginated && contacts.length === 0) {
    return <Text>Associe um contato a este registro para abrir uma conversa no WhatsApp.</Text>;
  }
  if (!paginated && contacts.length === 1) {
    return (
      <Flex direction="column" gap="small">
        <Text>{contacts[0].label}</Text>
        <ContactHistory key={contacts[0].value} contactId={contacts[0].value} />
      </Flex>
    );
  }

  const selectedContact = contacts.find(({ value }) => value === selection);
  return (
    <Flex direction="column" gap="small">
      <Select name="whatsapp-contact" label="Contato da conversa" placeholder="Selecione um contato"
        options={contacts} value={selectedContact?.value} onChange={(value) => setSelection(String(value))} />
      {paginated && <Flex gap="small" align="center">
        <Button disabled={!pagination.hasPreviousPage} onClick={() => { setSelection(undefined); pagination.previousPage(); }}>
          Anterior
        </Button>
        <Text>Página {pagination.currentPage}</Text>
        <Button disabled={!pagination.hasNextPage} onClick={() => { setSelection(undefined); pagination.nextPage(); }}>
          Próxima
        </Button>
      </Flex>}
      {selectedContact && <ContactHistory key={selectedContact.value} contactId={selectedContact.value} />}
    </Flex>
  );
}

function ContactHistory({ contactId }: { contactId: string }) {
  const { openIframeModal } = useExtensionActions<WhatsAppCardLocation>();
  const [expanded, setExpanded] = useState(false);
  const templateAttempt = useRef<TemplateAttempt>();
  const expandedHistory = useRef<{ messages: HistoryPage["messages"]; fullReadAt: number }>();
  const historyEpoch = useRef(0);
  const [revision, setRevision] = useState(0);
  const [view, setView] = useState<View>({ loading: true });
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendNotice, setSendNotice] = useState("");
  const [uploadId, setUploadId] = useState<string | null>(null);
  const [attachment, setAttachment] = useState<{ filename: string; kind: string } | null>(null);
  const [openingPicker, setOpeningPicker] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [fileInputVersion, setFileInputVersion] = useState(0);
  const inFlight = useRef(false);
  const fileInFlight = useRef(false);
  const attempt = useRef<{ text: string; requestId: string; uploadId?: string } | null>(null);
  const endpoint = `${config.apiOrigin}/crm/contacts/${encodeURIComponent(contactId)}/whatsapp`;

  function clearHistory(error: string) {
    expandedHistory.current = undefined;
    attempt.current = null;
    templateAttempt.current = undefined;
    setDraft("");
    setUploadId(null);
    setAttachment(null);
    setSendNotice("");
    setView({ error });
  }

  useEffect(() => {
    const epoch = historyEpoch.current;
    let current = true;
    let nextRefresh: ReturnType<typeof setTimeout> | undefined;
    const active = () => current && historyEpoch.current === epoch;
    async function readPage(cursor?: string): Promise<HistoryPage> {
      const suffix = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
      const response = await hubspot.fetch(endpoint + suffix, { method: "GET", timeout: 12000 });
      if (!response.ok) {
        throw new Error([401, 403, 404].includes(response.status)
          ? historyUnavailable
          : "Não foi possível carregar o histórico agora.");
      }
      return await response.json() as HistoryPage;
    }
    async function read() {
      try {
        const readAt = Date.now();
        const page = await readPage();
        const messages = [...page.messages];
        let nextCursor = page.nextCursor;
        if (expanded) {
          const cached = expandedHistory.current;
          const previous = cached && readAt - cached.fullReadAt < expandedHistoryRefreshMs ? cached : undefined;
          const newestSavedId = previous?.messages[0]?.id;
          const visited = new Set<string>();
          let foundSaved = page.messages.some(({ id }) => id === newestSavedId);
          while (active() && nextCursor && !foundSaved) {
            if (visited.has(nextCursor)) throw new Error("Não foi possível carregar todo o histórico.");
            visited.add(nextCursor);
            const older = await readPage(nextCursor);
            messages.push(...older.messages);
            nextCursor = older.nextCursor;
            foundSaved = older.messages.some(({ id }) => id === newestSavedId);
          }
          if (foundSaved && nextCursor && previous) {
            const fetched = new Set(messages.map(({ id }) => id));
            messages.push(...previous.messages.filter(({ id }) => !fetched.has(id)));
          }
          if (active()) {
            expandedHistory.current = { messages, fullReadAt: nextCursor && previous ? previous.fullReadAt : readAt };
          }
        }
        if (active()) setView({ page: { ...page, messages, nextCursor: expanded ? null : nextCursor } });
      } catch (error) {
        if (!active()) return;
        if (error instanceof Error && error.message === historyUnavailable) {
          clearHistory(historyUnavailable);
        } else {
          setView((previous) => "page" in previous
            ? { page: previous.page, stale: true }
            : { error: "Não foi possível carregar o histórico agora." });
        }
      } finally {
        if (active()) nextRefresh = setTimeout(() => { void read(); }, 15000);
      }
    }
    void read();
    return () => { current = false; clearTimeout(nextRefresh); };
  }, [endpoint, expanded, revision]);

  useEffect(() => {
    if (!uploadId || attachment) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = Date.now() + 300000;
    async function checkUpload() {
      try {
        const response = await hubspot.fetch(`${endpoint}?staged=${uploadId}`, { method: "GET", timeout: 8000 });
        if (!active) return;
        if (response.ok) {
          const result = await response.json() as { upload: typeof attachment };
          if (active && result.upload) {
            setAttachment(result.upload);
            return;
          }
        }
      } catch {
        // Retry while the picker session is active.
      }
      if (!active) return;
      if (Date.now() < deadline) timer = setTimeout(() => { void checkUpload(); }, 2500);
      else setUploadId(null);
    }
    void checkUpload();
    return () => { active = false; clearTimeout(timer); };
  }, [endpoint, uploadId, attachment]);

  async function pickAttachment(record = false) {
    setOpeningPicker(true);
    setSendNotice("");
    try {
      const id = globalThis.crypto.randomUUID();
      const response = await hubspot.fetch(`${endpoint}?pick=${id}${record ? "&record=1" : ""}`, {
        method: "GET", timeout: 10000,
      });
      if (!response.ok) throw new Error("picker_unavailable");
      const { url } = await response.json() as { url: string };
      openIframeModal({
        uri: url,
        width: record ? 440 : 520, height: record ? 230 : 280,
        title: record ? "Gravar áudio" : "Anexar ao WhatsApp",
      }, record ? () => setRevision((value) => value + 1) : undefined);
      if (!record) {
        setAttachment(null);
        setUploadId(id);
      }
    } catch {
      setSendNotice(record ? "Não foi possível abrir o gravador." : "Não foi possível abrir o seletor de anexos.");
    } finally {
      setOpeningPicker(false);
    }
  }

  async function attachLocalFile(event: unknown) {
    if (fileInFlight.current || inFlight.current) return;
    const input = event as File & { target?: { files?: ArrayLike<File> }; files?: ArrayLike<File> };
    const file = input?.target?.files?.[0] ?? input?.files?.[0] ?? input;
    if (!file || typeof file.arrayBuffer !== "function") return;
    setAttachment(null);
    setUploadId(null);
    setSendNotice("");
    setFileInputVersion((value) => value + 1);
    if (!file.size || file.size > uploadMaxBytes) {
      setSendNotice("Escolha um arquivo de até 16 MB.");
      return;
    }
    fileInFlight.current = true;
    setUploadingFile(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const id = globalThis.crypto.randomUUID();
      for (let offset = 0; offset < bytes.length; offset += uploadPartBytes) {
        const response = await hubspot.fetch(`${endpoint}?uploadPart=1`, {
          method: "POST", timeout: 12000,
          body: {
            uploadId: id, part: offset / uploadPartBytes, totalBytes: bytes.length,
            filename: file.name.slice(0, 160), data: encodePart(bytes.subarray(offset, offset + uploadPartBytes)),
          },
        });
        if (response.status === 415) {
          setSendNotice("Formato incompatível ou foto acima de 5 MB.");
          return;
        }
        if (!response.ok) throw new Error("attachment_upload_failed");
      }
      const staged = await hubspot.fetch(`${endpoint}?staged=${id}`, { method: "GET", timeout: 8000 });
      if (!staged.ok) throw new Error("attachment_not_staged");
      const { upload } = await staged.json() as { upload: { filename: string; kind: string } | null };
      if (!upload) throw new Error("attachment_not_staged");
      setAttachment(upload);
      setUploadId(id);
    } catch {
      setSendNotice("Não foi possível anexar o arquivo. Tente selecioná-lo novamente.");
    } finally {
      fileInFlight.current = false;
      setUploadingFile(false);
    }
  }

  function previewAttachment(file: NonNullable<HistoryPage["messages"][number]["attachment"]>) {
    const audio = file.kind === "audio";
    openIframeModal({
      uri: `${file.url}&preview=1`,
      width: audio ? 510 : 850,
      height: audio ? 175 : 640,
      title: audio ? "Áudio do WhatsApp" : file.filename || "Documento do WhatsApp",
    });
  }

  function load(showAll: boolean) {
    historyEpoch.current++;
    if (!showAll) expandedHistory.current = undefined;
    setView((previous) => "page" in previous ? previous : { loading: true });
    setExpanded(showAll);
    setRevision((value) => value + 1);
  }

  async function send() {
    const selectedUpload = attachment ? uploadId ?? undefined : undefined;
    const text = attachment?.kind === "audio" ? "" : draft.trim();
    if ((!text && !selectedUpload) || inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    setSendNotice("");
    try {
      if (attempt.current?.text !== text || attempt.current?.uploadId !== selectedUpload) {
        attempt.current = { text, requestId: globalThis.crypto.randomUUID(), uploadId: selectedUpload };
      }
      const response = await hubspot.fetch(endpoint, {
        method: "POST", timeout: 15000, body: attempt.current,
      });
      if (response.ok) {
        setSendNotice(response.status === 202 ? "Envio em andamento." : "Mensagem aceita pela Meta.");
        if (attachment?.kind !== "audio") setDraft("");
        setAttachment(null);
        setUploadId(null);
        attempt.current = null;
        load(expanded);
      } else if (response.status === 409) {
        setSendNotice("O envio está indisponível para esta conversa. Atualize o histórico.");
        setRevision((value) => value + 1);
      } else if ([401, 403, 404].includes(response.status)) {
        historyEpoch.current++;
        clearHistory("Seu acesso a esta conversa não está disponível.");
        setRevision((value) => value + 1);
      } else {
        setSendNotice("O envio não foi confirmado. Confira o histórico antes de criar outra mensagem.");
      }
    } catch {
      setSendNotice("O envio não foi confirmado. Confira o histórico antes de tentar novamente.");
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  if ("loading" in view) return <Text>Carregando conversa…</Text>;
  if ("error" in view) return (
    <Flex direction="column" gap="small">
      <Text>{view.error}</Text>
      <Button onClick={() => load(expanded)}>Tentar novamente</Button>
      {expanded && <Button variant="transparent" onClick={() => load(false)}>Voltar às recentes</Button>}
    </Flex>
  );

  const { page } = view;
  const contactName = page.contactName || "Contato";
  const open = page.windowOpen && page.windowOpenUntil !== null &&
    Date.parse(page.windowOpenUntil) > Date.now();
  const hasOlder = page.messages.length > visibleMessageLimit || Boolean(page.nextCursor);
  const messages = (expanded ? [...page.messages] : page.messages.slice(0, visibleMessageLimit)).reverse();
  return (
    <Flex direction="column" gap="medium">
      {view.stale && <Text variant="microcopy">Atualização pendente. Exibindo o último histórico disponível.</Text>}
      {(hasOlder || expanded) && <Flex justify="center">
        <Button variant="transparent" onClick={() => load(!expanded)}>
          {expanded ? "Voltar às recentes" : "Mensagens anteriores"}
        </Button>
      </Flex>}
      <Flex direction="column" gap="small">
        {messages.length === 0 && <Text>As mensagens desta conversa aparecerão aqui.</Text>}
        {messages.map((message, index) => {
          const outgoing = message.direction === "outbound";
          const timestamp = new Date(message.createdAt);
          const day = timestamp.toLocaleDateString("pt-BR");
          const previous = messages[index - 1];
          const showDay = !previous || new Date(previous.createdAt).toLocaleDateString("pt-BR") !== day;
          const dayLabel = day === new Date().toLocaleDateString("pt-BR") ? "Hoje" : day;
          const time = timestamp.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
          const status = labels[message.status] ?? message.status;
          return (
            <Flex key={message.id} direction="column" gap="small">
              {showDay && <Flex justify="center"><Text variant="microcopy">{dayLabel}</Text></Flex>}
              <Flex justify={outgoing ? "end" : "start"} gap="medium">
                {outgoing && <Box flex={1}><Text> </Text></Box>}
                <Box flex={4}>
                  <Tile compact>
                    <Flex direction="column" gap="flush">
                      <Flex align="center" gap="extra-small" wrap>
                        <Tag variant={outgoing ? "success" : "info"}>
                          {outgoing ? message.authorName || "Autor indisponível" : contactName}
                        </Tag>
                        <Text variant="microcopy">{outgoing ? `${time} · ${status}` : time}</Text>
                      </Flex>
                      {message.text && <Text>{message.text}</Text>}
                      {message.attachment && (message.attachment.kind === "image"
                        ? <Image src={message.attachment.url} href={message.attachment.url}
                          alt="Abrir foto do WhatsApp" width={176} />
                        : <Button variant="transparent" onClick={() => { if (message.attachment) previewAttachment(message.attachment); }}>
                          {message.attachment.kind === "audio" ? "Ouvir áudio" : `Ver ${message.attachment.filename || "PDF"}`}
                        </Button>)}
                    </Flex>
                  </Tile>
                </Box>
                {!outgoing && <Box flex={1}><Text> </Text></Box>}
              </Flex>
            </Flex>
          );
        })}
      </Flex>
      <Divider />
      <Flex direction="column" gap="small">
        <Flex align="center" justify="center" gap="extra-small">
          {page.canUpload && (page.canUploadDirectly
            ? (open && !sending && !uploadingFile && <Box flex="initial">
                <FileInput key={fileInputVersion} name="whatsapp-attachment"
                  onChange={(event: unknown) => { void attachLocalFile(event); }} />
              </Box>)
            : <Button variant="secondary" disabled={!open || sending || openingPicker} onClick={() => { void pickAttachment(); }}>
                {attachment ? "Trocar anexo" : "Anexar"}
              </Button>)}
          {page.canUpload && <Button variant="secondary" disabled={!open || sending || openingPicker || uploadingFile} onClick={() => { void pickAttachment(true); }}>
            Gravar áudio
          </Button>}
          <Button variant="primary" disabled={!open || sending || uploadingFile || (!draft.trim() && !attachment) ||
            Boolean(attachment && attachment.kind !== "audio" && [...draft.trim()].length > 1024)}
            onClick={() => { void send(); }}>
            {sending ? "Enviando…" : "Enviar"}
          </Button>
        </Flex>
        <TextArea
          name="whatsapp-reply" label="" value={draft} onInput={setDraft}
          placeholder="Escreva uma mensagem…" maxLength={4096} readOnly={!open || sending} rows={2}
        />
        {uploadingFile && <Text>Carregando anexo…</Text>}
        {attachment && <Flex align="center" gap="small" wrap>
          <Text>{attachment.filename}</Text>
          <Button variant="transparent" disabled={sending} onClick={() => { setAttachment(null); setUploadId(null); }}>
            Remover anexo
          </Button>
        </Flex>}
        {attachment?.kind === "audio" && draft.trim() && <Text variant="microcopy">O texto ficará como rascunho após o envio do áudio.</Text>}
        {attachment && attachment.kind !== "audio" && [...draft.trim()].length > 1024 &&
          <Text variant="microcopy">A legenda do anexo aceita até 1.024 caracteres.</Text>}
        {!open && <Text variant="microcopy">Uma nova mensagem do contato libera o texto livre por 24 horas.</Text>}
        {sendNotice && <Text>{sendNotice}</Text>}
        {page.canUseTemplates && <WhatsAppTemplatePicker endpoint={endpoint} windowOpen={open}
          attempt={templateAttempt} onSent={() => setRevision((value) => value + 1)} />}
      </Flex>
      <Divider />
      <Flex justify="center">
        <Tag variant={open ? "success" : "warning"}>
          {open ? "Janela aberta" : "Janela fechada"}
        </Tag>
      </Flex>
    </Flex>
  );
}
