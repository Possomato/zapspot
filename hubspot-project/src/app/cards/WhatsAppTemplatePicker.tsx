import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { Button, Flex, Select, Text, Tile, hubspot } from "@hubspot/ui-extensions";

type Template = { id: string; name: string; language: string; text: string; previewHash: string };
type Catalog = {
  templates: Template[]; canSend: boolean; after?: string; contactAvailable?: boolean;
  consentPhone?: string; optedOut?: boolean;
};

const sendErrors: Record<string, string> = {
  consent_missing: "O contato precisa autorizar mensagens da equipe no WhatsApp antes do envio.",
  template_changed: "O template mudou. Atualize a lista e confira a nova prévia.",
  template_unavailable: "Este template não está mais disponível. Atualize a lista.",
  no_conversation: "Confira se o contato tem um telefone com código do país e se ele corresponde ao número vinculado ao ZapSpot.",
  failed: "O envio ficou sem confirmação. Confira o histórico antes de tentar novamente.",
};

export type TemplateAttempt = { key: string; requestId: string };

export function WhatsAppTemplatePicker({ endpoint, onSent, windowOpen, attempt }: {
  endpoint: string; onSent: () => void; windowOpen: boolean;
  attempt: MutableRefObject<TemplateAttempt | undefined>;
}) {
  const [visible, setVisible] = useState(false);
  const [catalog, setCatalog] = useState<Catalog>();
  const [loadError, setLoadError] = useState(false);
  const [pages, setPages] = useState<(string | undefined)[]>([undefined]);
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<string>();
  const [sending, setSending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState("");
  const inFlight = useRef(false);
  const after = pages[pages.length - 1];
  const template = catalog?.templates.find(({ id }) => id === selected);
  const url = `${endpoint}?templates=1`;

  useEffect(() => {
    if (!visible) return;
    let active = true;
    async function load() {
      setCatalog(undefined);
      setLoadError(false);
      setSelected(undefined);
      setConfirming(false);
      try {
        const response = await hubspot.fetch(url + (after ? `&after=${encodeURIComponent(after)}` : ""), {
          method: "GET", timeout: 12000,
        });
        if (!response.ok) throw new Error();
        const next = await response.json() as Catalog;
        if (active) setCatalog(next);
      } catch {
        if (active) setLoadError(true);
      }
    }
    void load();
    return () => { active = false; };
  }, [url, after, revision, visible]);

  function refresh() {
    setPages([undefined]);
    setNotice("");
    setRevision((value) => value + 1);
  }

  async function registerConsent() {
    if (!catalog?.consentPhone || !confirming || inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    setNotice("");
    try {
      const response = await hubspot.fetch(url, {
        method: "POST", timeout: 12000, body: { confirmConsentFor: catalog.consentPhone },
      });
      const { status } = await response.json() as { status?: string };
      if (response.ok && status === "recorded") {
        setCatalog({ ...catalog, canSend: true, contactAvailable: true, consentPhone: undefined });
        setConfirming(false);
        setNotice("Autorização registrada.");
      } else {
        const messages: Record<string, string> = {
          phone_conflict: "O número já está vinculado ou mudou. Confira o cadastro antes de continuar.",
          phone_changed: "O telefone mudou no HubSpot. Atualize a lista para conferir o número.",
          opted_out: "Este contato pediu para não receber mensagens pelo WhatsApp.",
        };
        setNotice(messages[status ?? ""] ?? "Não foi possível registrar a autorização.");
      }
    } catch {
      setNotice("Não foi possível confirmar o registro da autorização. Atualize a lista antes de tentar de novo.");
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  async function send() {
    if (!template || !catalog?.canSend || inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    setNotice("");
    const { id, name, language, previewHash } = template;
    const key = `${id}:${previewHash}`;
    if (attempt.current?.key !== key) attempt.current = { key, requestId: globalThis.crypto.randomUUID() };
    try {
      const response = await hubspot.fetch(url, {
        method: "POST", timeout: 15000,
        body: { requestId: attempt.current.requestId, template: { id, name, language, previewHash } },
      });
      const result = await response.json() as { status?: string };
      if (response.ok) {
        setSelected(undefined);
        attempt.current = undefined;
        const accepted = windowOpen ? "Template aceito pela Meta."
          : "Template aceito pela Meta. Aguarde a resposta do contato para enviar texto livre.";
        setNotice(response.status === 202 ? "Envio em andamento. Acompanhe no histórico." : accepted);
        onSent();
      } else {
        setNotice(sendErrors[result.status ?? ""] ?? "Não foi possível confirmar o envio do template. Confira o histórico.");
      }
    } catch {
      setNotice("Não foi possível confirmar o envio do template. Confira o histórico.");
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  return (
    <Flex direction="column" gap="small">
      <Flex justify="center">
        <Button variant={windowOpen || visible ? "secondary" : "primary"} disabled={sending}
          onClick={() => { setVisible((value) => !value); }}>
          {visible ? "Ocultar templates" : "Escolher template"}
        </Button>
      </Flex>
      {visible && <>
        {loadError ? <Text>Não foi possível carregar os templates.</Text> : !catalog && <Text>Carregando templates…</Text>}
        {catalog && <>
          {catalog.templates.length ? <Select
            name="whatsapp-template" label="Template do WhatsApp" placeholder="Selecione um template"
            options={catalog.templates.map(({ id, name, language }) => ({ value: id, label: `${name} · ${language}` }))}
            readOnly={sending} value={selected} onChange={(value) => { setSelected(String(value)); setNotice(""); }}
          /> : <Text>{catalog.after || pages.length > 1 ? "Nenhum template compatível nesta página." : "Nenhum template aprovado compatível."}</Text>}
          {!catalog.canSend && <Text variant="microcopy">
            {catalog.optedOut ? "Este contato pediu para não receber mensagens pelo WhatsApp."
              : catalog.consentPhone ? "Registre a autorização recebida do contato para habilitar o envio."
              : catalog.contactAvailable === false ? sendErrors.no_conversation : sendErrors.consent_missing}
          </Text>}
          {catalog.consentPhone && (confirming ? <>
            <Text>Confirme somente se o contato autorizou receber mensagens de atendimento da sua empresa no número {catalog.consentPhone}.</Text>
            <Flex gap="extra-small" wrap>
              <Button variant="secondary" disabled={sending} onClick={() => { void registerConsent(); }}>Confirmar autorização</Button>
              <Button variant="transparent" disabled={sending} onClick={() => setConfirming(false)}>Cancelar</Button>
            </Flex>
          </> : <Button variant="secondary" disabled={sending} onClick={() => { setConfirming(true); setNotice(""); }}>
            Registrar autorização
          </Button>)}
          {template && <>
            <Tile compact>
              <Flex direction="column" gap="extra-small">
                <Text format={{ fontWeight: "bold" }}>Prévia</Text>
                {template.text.split("\n").map((line, index) => <Text key={index}>{line || " "}</Text>)}
              </Flex>
            </Tile>
            <Flex justify="center">
              <Button variant="primary" disabled={!catalog.canSend || sending} onClick={() => { void send(); }}>
                {sending ? "Enviando…" : "Enviar template"}
              </Button>
            </Flex>
          </>}
        </>}
        {notice && <Text>{notice}</Text>}
        {(loadError || catalog) && <Flex justify="center" gap="extra-small" wrap>
          {pages.length > 1 && <Button variant="transparent" disabled={sending}
            onClick={() => { setNotice(""); setPages(pages.slice(0, -1)); }}>Anterior</Button>}
          {catalog?.after && <Button variant="transparent" disabled={sending}
            onClick={() => { setNotice(""); setPages([...pages, catalog.after]); }}>Próxima</Button>}
          <Button variant="transparent" disabled={sending} onClick={refresh}>{loadError ? "Tentar novamente" : "Atualizar templates"}</Button>
        </Flex>}
      </>}
    </Flex>
  );
}
