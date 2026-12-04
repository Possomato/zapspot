export const metadata = { title: "Assinatura" };

export default function Checkout() {
  return (
    <>
      <h1>Assine o ZapSpot</h1>
      <section className="panel">
        <h2>Plano mensal</h2>
        <p><strong>R$ 199,00 por mês</strong> · renovação automática</p>
        <p>Conecte o WhatsApp da sua equipe à HubSpot. O acesso acompanha o período pago.</p>
        <p className="notice">Esta prévia simula a contratação e a instalação.</p>
        <a className="button" href="/onboarding/demo">Simular contratação</a>
      </section>
    </>
  );
}
