export const metadata = { title: "Guia de instalação" };

export default function SetupGuide() {
  return (
    <>
      <h1>Configure sua instância ZapSpot</h1>
      <p>Use os apps HubSpot e Meta da empresa e um número habilitado para a WhatsApp Cloud API.</p>
      <ol className="steps">
        <li><strong>Prepare a instalação</strong><span>Configure a origem, o portal HubSpot, o app Meta e a senha administrativa no servidor. Registre o canal personalizado na HubSpot.</span></li>
        <li><strong>Autorize a HubSpot</strong><span>Entre no assistente com o usuário admin. Autorize o app no portal configurado com um usuário que tenha permissão para instalar aplicativos.</span></li>
        <li><strong>Conecte o WhatsApp</strong><span>Configure o webhook no painel da Meta. Informe os IDs do portfólio, da WABA e do número e o token do usuário do sistema administrador. Confirme a conexão.</span></li>
        <li><strong>Escolha o Inbox da HubSpot</strong><span>Selecione onde a equipe responderá. Envie e responda a uma mensagem de teste para validar o fluxo completo.</span></li>
      </ol>
      <a className="button" href="/onboarding">Abrir assistente</a>
    </>
  );
}
