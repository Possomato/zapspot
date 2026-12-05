export const metadata = { title: "Guia de instalação" };

export default function SetupGuide() {
  return (
    <>
      <h1>Instale o ZapSpot</h1>
      <p>Conecte a HubSpot, configure o número na Meta e escolha onde a equipe vai receber as conversas.</p>
      <ol className="steps">
        <li>
          <strong>1. Autorize a HubSpot</strong>
          <span>Use uma conta habilitada para o ZapSpot e entre como super admin ou com permissão para instalar aplicativos. Revise as permissões pedidas na tela da HubSpot.</span>
        </li>
        <li>
          <strong>2. Conecte o WhatsApp</strong>
          <span>Abra a configuração da Meta com um administrador do portfólio empresarial. Tenha acesso ao número para receber o código de verificação e cadastre o meio de pagamento da empresa no WhatsApp Manager para enviar mensagens.</span>
        </li>
        <li>
          <strong>3. Escolha o Inbox da HubSpot</strong>
          <span>Selecione o Inbox em que a equipe vai responder. Confira o checklist, envie uma mensagem de teste para o número conectado e responda pelo Inbox.</span>
        </li>
        <li>
          <strong>4. Adicione o card ao registro</strong>
          <span>Na HubSpot, abra Configurações → Objetos → Contatos → Personalização do registro e adicione o card WhatsApp. Se a equipe atender pelo objeto Leads, adicione o card também ao layout de Leads.</span>
        </li>
      </ol>
      <div className="actions">
        <a className="button" href="/onboarding">Iniciar instalação</a>
        <a className="text-link" href="/ajuda/suporte">Falar com o suporte</a>
      </div>
    </>
  );
}
