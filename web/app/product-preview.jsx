"use client";

import { useState } from "react";

export function ProductPreview() {
  const [example, setExample] = useState("chat");
  return (
    <div className="preview" aria-label="Prévia ilustrativa do ZapSpot">
      <div className="preview-top">
        <span>ZapSpot WhatsApp</span>
        <span className="preview-context">{example === "chat" ? "Registro de contato" : "Workflow da HubSpot"}</span>
      </div>
      <div className="preview-tabs" role="group" aria-label="Escolha o exemplo">
        <button type="button" aria-pressed={example === "chat"} onClick={() => setExample("chat")}>Conversa</button>
        <button type="button" aria-pressed={example === "workflow"} onClick={() => setExample("workflow")}>Workflow</button>
      </div>
      <div className="preview-body" hidden={example !== "chat"}>
        <div className="chat-date">Exemplo de atendimento</div>
        <div className="message inbound"><strong>Camila Rocha</strong><span>Oi! Pode me atualizar sobre minha solicitação?</span><time>10:14</time></div>
        <div className="message outbound"><strong>Marina · Atendimento</strong><span>Oi, Camila! Vou conferir e te retorno por aqui.</span><time>10:16</time></div>
        <div className="composer">Escreva uma mensagem… <span>Enviar</span></div>
      </div>
      <div className="preview-body" hidden={example !== "workflow"}>
        <div className="flow-node"><strong>Gatilho</strong><span>Situação do atendimento · Aguardando equipe</span></div>
        <div className="flow-node"><strong>Atraso</strong><span>2 dias</span></div>
        <div className="flow-node active"><strong>ZapSpot · Enviar template</strong><span>Executar se ainda estiver aguardando equipe.</span></div>
      </div>
    </div>
  );
}
