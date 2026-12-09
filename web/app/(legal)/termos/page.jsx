import { getInstance } from "../../instance";

export const metadata = { title: "Operação da instância" };
export const dynamic = "force-dynamic";

export default async function Terms() {
  const { operatorName } = await getInstance();
  return (
    <>
      <h1>Operação da instância</h1>
      <p>{operatorName ? <>Esta instalação é operada por <strong>{operatorName}</strong>.</> : "O operador desta instalação ainda não foi informado."}</p>
      <p>Cada instalação conecta os apps HubSpot e Meta da empresa. A disponibilidade dos recursos depende dos planos, das permissões e das configurações dessas contas.</p>
      <p>Consulte o operador para obter as condições aplicáveis ao seu acesso e as orientações de suporte.</p>
      <a className="text-link" href="/ajuda/suporte">Ajuda da instância</a>
    </>
  );
}
