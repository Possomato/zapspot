export const metadata = { title: "Suporte" };

export default function Support() {
  return (
    <>
      <h1>Suporte ZapSpot</h1>
      <p>Encontre a etapa em que a instalação parou e veja como retomar.</p>
      <ul className="steps">
        <li><strong>HubSpot</strong><span>Confirme que a conta está habilitada para o ZapSpot e que seu usuário tem permissão para instalar aplicativos.</span></li>
        <li><strong>WhatsApp</strong><span>Peça ao administrador da Meta para abrir a configuração com acesso ao número e ao portfólio da empresa.</span></li>
        <li><strong>Inbox</strong><span>Confirme que a conta HubSpot tem um Inbox ativo e volte à etapa de escolha do Inbox.</span></li>
      </ul>
      <p>Se precisar de ajuda, escreva para o suporte com o ID da conta HubSpot, a etapa em que parou e a mensagem de erro.</p>
      <div className="actions">
        <a className="button" href="mailto:gahboni70@gmail.com">Enviar e-mail ao suporte</a>
        <a className="text-link" href="/ajuda/instalacao">Abrir guia de instalação</a>
      </div>
    </>
  );
}
