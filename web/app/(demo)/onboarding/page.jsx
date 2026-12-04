export const metadata = { title: "Instalação" };

export default function Onboarding() {
  return (
    <>
      <h1>Instale o ZapSpot</h1>
      <p>Veja como a HubSpot e o WhatsApp são conectados ao ZapSpot.</p>
      <ol className="steps">
        <li><strong>HubSpot</strong><span>Escolha sua conta e autorize o aplicativo.</span></li>
        <li><strong>WhatsApp</strong><span>Conecte seu número e faça um teste de atendimento.</span></li>
      </ol>
      <a className="button" href="/onboarding/demo">Simular instalação</a>
    </>
  );
}
