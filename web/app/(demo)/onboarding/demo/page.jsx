export const metadata = { title: "Instalação simulada" };

export default function Demo() {
  return (
    <>
      <h1>Instalação simulada</h1>
      <p>Você concluiu a demonstração.</p>
      <ol className="steps">
        <li><strong>HubSpot</strong><span>Autorização simulada.</span></li>
        <li><strong>WhatsApp</strong><span>O número é conectado durante a instalação real.</span></li>
      </ol>
      <a className="button" href="/">Voltar ao ZapSpot</a>
    </>
  );
}
