export const metadata = { title: "Minha conta" };

export default function Account() {
  return (
    <>
      <h1>Minha conta</h1>
      <section className="panel">
        <h2>ZapSpot mensal</h2>
        <p>Na instalação real, esta página mostra a assinatura, o período pago e o status da conexão.</p>
        <a className="button" href="/checkout">Ver demonstração</a>
      </section>
    </>
  );
}
