import { getInstance } from "../../instance";

export const metadata = { title: "Ajuda da instância" };
export const dynamic = "force-dynamic";

export default async function Support() {
  const { operatorName } = await getInstance();
  return (
    <>
      <h1>Ajuda da instância</h1>
      <ul className="steps">
        <li><strong>HubSpot</strong><span>Confira o ID do portal configurado e a permissão do usuário para instalar aplicativos.</span></li>
        <li><strong>WhatsApp</strong><span>Confira o vínculo do app, do token, do portfólio, da conta WhatsApp Business e do número. Revise o callback e o campo messages no painel do app Meta.</span></li>
        <li><strong>Inbox</strong><span>Se o canal ainda estiver pendente, confirme que o portal tem um Inbox ativo e selecione-o no assistente.</span></li>
      </ul>
      <p>Para ajuda, informe a etapa e a mensagem de erro à equipe que administra {operatorName || "esta instalação"}. Omita senhas e tokens.</p>
      <a className="text-link" href="/ajuda/instalacao">Consultar o guia de instalação</a>
    </>
  );
}
