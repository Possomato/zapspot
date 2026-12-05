export const metadata = { title: "Termos de Uso" };

const support = "mailto:gahboni70@gmail.com";

export default function Terms() {
  return (
    <>
      <h1>Termos de Uso</h1>
      <p>Última atualização: 5 de dezembro de 2026. Estes termos regem o uso do ZapSpot, oferecido por Gabriel Bonifacio Possomato, pessoa física, com contato em Iperó/SP (&quot;ZapSpot&quot;). Ao instalar ou usar o ZapSpot, a empresa cliente aceita estes termos.</p>

      <h2>O serviço</h2>
      <p>O ZapSpot conecta um número do WhatsApp Business da empresa cliente ao Inbox e ao CRM da HubSpot: recebe as mensagens do WhatsApp na HubSpot, envia as respostas da equipe e permite enviar modelos aprovados por automações da HubSpot.</p>

      <h2>Requisitos</h2>
      <ul className="steps">
        <li><strong>HubSpot</strong><span>Uma conta HubSpot com plano compatível e um usuário com permissão para instalar aplicativos.</span></li>
        <li><strong>Meta</strong><span>Um portfólio empresarial na Meta, um número apto à WhatsApp Business Platform e um meio de pagamento cadastrado no WhatsApp Manager. As cobranças da Meta por conversas e modelos são feitas pela Meta diretamente à empresa cliente.</span></li>
      </ul>

      <h2>Responsabilidades da empresa cliente</h2>
      <p>A empresa cliente é responsável pelo conteúdo que envia, por ter o consentimento (opt-in) dos contatos antes de enviar mensagens pelo WhatsApp e por cumprir as <a className="text-link" href="https://business.whatsapp.com/policy">políticas do WhatsApp Business</a>, os termos da HubSpot e a legislação aplicável, incluindo a LGPD. É proibido usar o ZapSpot para spam, conteúdo ilegal ou mensagens enganosas.</p>

      <h2>Assinatura e cancelamento</h2>
      <p>O ZapSpot é cobrado por assinatura, conforme o plano exibido no site no momento da contratação. A empresa pode cancelar a qualquer momento em Minha conta; o acesso segue até o fim do período já pago. Não há reembolso de período já pago, salvo quando a lei exigir.</p>

      <h2>Disponibilidade</h2>
      <p>Trabalhamos para manter o serviço disponível, mas ele depende da HubSpot e da Meta. Mudanças, limites ou indisponibilidades nessas plataformas podem afetar o ZapSpot sem aviso prévio.</p>

      <h2>Dados pessoais</h2>
      <p>O tratamento de dados segue a nossa <a className="text-link" href="/privacidade">Política de Privacidade</a>.</p>

      <h2>Limitação de responsabilidade</h2>
      <p>Na medida permitida pela lei, a responsabilidade total do ZapSpot fica limitada ao valor pago pela empresa cliente nos 12 meses anteriores ao fato. O ZapSpot não responde por bloqueios ou restrições aplicados pela Meta ou pela HubSpot à conta da empresa cliente.</p>

      <h2>Encerramento</h2>
      <p>Podemos suspender o acesso em caso de violação destes termos ou das políticas da Meta. Após o encerramento, os dados são excluídos conforme a Política de Privacidade.</p>

      <h2>Contato e foro</h2>
      <p>Dúvidas: <a className="text-link" href={support}>suporte</a>. Fica eleito o foro da comarca a que pertence o município de Iperó/SP para resolver controvérsias, salvo disposição legal em contrário.</p>
    </>
  );
}
