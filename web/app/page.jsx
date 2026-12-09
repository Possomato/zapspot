import { getInstance } from "./instance";
import { ProductPreview } from "./product-preview";
import { Wordmark } from "./wordmark";

export const dynamic = "force-dynamic";

export default async function Home() {
  const { operatorName, webInboxEnabled } = await getInstance();

  return (
    <>
      <header className="top shell">
        <Wordmark />
        <nav aria-label="Navegação principal">
          <a href="#produto">Produto</a><a href="#instalacao">Instalação</a>
        </nav>
        {webInboxEnabled
          ? <a className="text-link" href="/inbox">Abrir Inbox web</a>
          : <span>Inbox web {webInboxEnabled === null ? "indisponível" : "desabilitado"}</span>}
      </header>
      <main>
        <section className="hero shell">
          <div className="hero-copy">
            <p className="eyebrow">INSTÂNCIA ZAPSPOT</p>
            <p>{operatorName ? <>Operada por <strong>{operatorName}</strong></> : "Operador a configurar"}</p>
            <h1>O WhatsApp da sua equipe, dentro da <em>HubSpot.</em></h1>
            <p>Abra a conversa no registro, responda com texto ou mídia e acompanhe quem está esperando atendimento.</p>
            <div className="install-prep">
              <strong>Antes de começar</strong>
              <p>Na HubSpot, conte com um super admin ou alguém com permissão para instalar aplicativos. Na Meta, tenha um administrador do portfólio empresarial e acesso ao número para receber o código de verificação.</p>
            </div>
            <div className="actions">
              <a className="button" href="/onboarding">Configurar instância</a>
              <a className="text-link" href="#produto">Ver como funciona</a>
            </div>
          </div>
          <ProductPreview />
        </section>
        <section className="product shell" id="produto">
          <h2>Da conversa ao próximo passo</h2>
          <div className="features">
            <article><span className="feature-mark" aria-hidden="true">↔</span><h3>Converse no registro</h3><p>Envie e receba texto, áudio, fotos e documentos pelo card. Acesse a conversa do contato associado a um lead, negócio ou empresa.</p></article>
            <article><span className="feature-mark" aria-hidden="true">◎</span><h3>Organize por responsável</h3><p>Trabalhe com a carteira de cada atendente e identifique contatos que ainda aguardam resposta.</p></article>
            <article><span className="feature-mark" aria-hidden="true">⌘</span><h3>Use seus workflows</h3><p>Configure gatilhos e atrasos na HubSpot. Selecione um template aprovado ou envie texto dentro da janela de atendimento.</p></article>
          </div>
        </section>
        <section className="install shell" id="instalacao">
          <div><h2>Conecte sua conta</h2><p>Autorize a HubSpot, conecte seu número de WhatsApp e escolha o Inbox que receberá as mensagens.</p></div>
          <a href="/onboarding" className="button">Configurar instância</a>
        </section>
      </main>
      <footer className="shell footer"><Wordmark /><div className="actions">
        <a className="text-link" href="/ajuda/suporte">Ajuda</a>
        <a className="text-link" href="/privacidade">Dados da instância</a>
        <a className="text-link" href="/termos">Operação</a>
      </div></footer>
    </>
  );
}
