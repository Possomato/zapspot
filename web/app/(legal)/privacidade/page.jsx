import { getInstance } from "../../instance";

export const metadata = { title: "Dados da instância" };
export const dynamic = "force-dynamic";

export default async function Privacy() {
  const { operatorName } = await getInstance();
  return (
    <>
      <h1>Dados da instância</h1>
      <p>{operatorName ? <>Esta instalação é operada por <strong>{operatorName}</strong>.</> : "O operador desta instalação ainda não foi informado."}</p>
      <p>A instância pode armazenar IDs do portal e dos usuários HubSpot, autorizações cifradas, eventos de webhook, registros de contatos e conteúdo e status das conversas e anexos do WhatsApp.</p>
      <p>As integrações enviam dados à HubSpot e à Meta conforme as funções ativadas na instalação.</p>
      <p>Consulte o operador da sua instância para conhecer a política aplicável, os prazos de retenção e os canais de atendimento sobre dados pessoais.</p>
    </>
  );
}
