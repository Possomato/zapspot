export const metadata = { title: "Política de Privacidade" };

// DRAFT: fill in every [bracketed] field and have it legally reviewed before publishing.
const support = "mailto:gahboni70@gmail.com";

export default function Privacy() {
  return (
    <>
      <h1>Política de Privacidade</h1>
      <p>Última atualização: [DATA]. Esta política explica como o ZapSpot trata dados pessoais ao conectar o WhatsApp Business da sua empresa à HubSpot.</p>

      <h2>Quem somos</h2>
      <p>O ZapSpot é oferecido por [RAZÃO SOCIAL], CNPJ [CNPJ], com sede em [ENDEREÇO] (&quot;ZapSpot&quot;, &quot;nós&quot;). Contato sobre privacidade: <a className="text-link" href={support}>e-mail do suporte</a>.</p>

      <h2>Nosso papel</h2>
      <p>Para os dados da conta da empresa cliente (quem instala e administra o ZapSpot), somos controladores. Para as conversas e os dados dos contatos que a empresa atende pelo WhatsApp, atuamos como operadores, seguindo as instruções da empresa cliente, que é a controladora desses dados nos termos da LGPD (Lei 13.709/2018).</p>

      <h2>Dados que tratamos</h2>
      <ul className="steps">
        <li><strong>Conta HubSpot</strong><span>ID da conta (portal), autorização OAuth concedida ao ZapSpot e identificadores dos usuários da HubSpot que usam o card, para aplicar as permissões por contato.</span></li>
        <li><strong>Conta WhatsApp Business</strong><span>IDs da conta do WhatsApp Business, do número e do portfólio empresarial compartilhados pela empresa na configuração da Meta, além do token de acesso concedido ao ZapSpot.</span></li>
        <li><strong>Contatos e conversas</strong><span>Telefone e identificador do WhatsApp do contato, ID do contato na HubSpot, conteúdo das mensagens enviadas e recebidas (texto, imagens, documentos, áudios e modelos), horários e status de entrega e leitura.</span></li>
        <li><strong>Registros técnicos</strong><span>Eventos de webhook recebidos da Meta e da HubSpot, usados para processar mensagens sem duplicidade e investigar falhas.</span></li>
        <li><strong>Cobrança</strong><span>Dados de assinatura e faturas. Os dados de pagamento são coletados e processados diretamente pela Stripe; não armazenamos números de cartão.</span></li>
      </ul>

      <h2>Para que usamos</h2>
      <p>Usamos esses dados apenas para prestar o serviço contratado: entregar no Inbox e no CRM da HubSpot as mensagens recebidas pelo WhatsApp, enviar pelo WhatsApp as respostas, os modelos e as automações configuradas pela empresa, sincronizar arquivos de mídia, cobrar a assinatura e dar suporte. Não vendemos dados pessoais nem os usamos para publicidade.</p>

      <h2>Com quem compartilhamos</h2>
      <p>Somente com os fornecedores necessários ao serviço: Meta (WhatsApp Business Platform), HubSpot (CRM e Inbox da própria empresa cliente), Stripe (pagamentos) e [PROVEDOR DE HOSPEDAGEM] (servidores). Também podemos compartilhar dados quando a lei ou uma ordem de autoridade competente exigir.</p>

      <h2>Segurança</h2>
      <p>Os tokens de acesso da HubSpot e da Meta são guardados criptografados (AES-256-GCM). As comunicações usam HTTPS e as notificações da Meta são validadas por assinatura. O acesso aos servidores é restrito à equipe responsável.</p>

      <h2>Por quanto tempo guardamos</h2>
      <p>Guardamos os dados enquanto a empresa cliente mantiver o ZapSpot ativo. Depois do cancelamento ou da desinstalação, excluímos os dados em até [PRAZO] dias, salvo o que a lei exigir manter. As mensagens que já estiverem na HubSpot ficam sob controle da empresa cliente na própria HubSpot.</p>

      <h2 id="exclusao-de-dados">Exclusão de dados</h2>
      <p>Para pedir a exclusão dos seus dados:</p>
      <ol className="steps">
        <li><strong>Empresa cliente</strong><span>Desinstale o ZapSpot na HubSpot e envie um e-mail ao suporte com o ID da conta HubSpot pedindo a exclusão. Confirmamos por e-mail quando terminar.</span></li>
        <li><strong>Contato atendido pelo WhatsApp</strong><span>Fale primeiro com a empresa que conversou com você, que é a controladora dos seus dados. Se preferir, escreva ao suporte informando o número de telefone; repassamos o pedido à empresa e excluímos os dados que guardamos em nome dela.</span></li>
        <li><strong>Usuário que entrou com o Facebook</strong><span>Remova o ZapSpot em Configurações do Facebook &gt; Apps e sites e escreva ao suporte pedindo a exclusão dos dados ligados à sua conta.</span></li>
      </ol>
      <p>Respondemos pedidos de exclusão em até [PRAZO] dias.</p>

      <h2>Seus direitos</h2>
      <p>Você pode pedir confirmação do tratamento, acesso, correção, portabilidade, informação sobre compartilhamento e exclusão, nos termos da LGPD. Escreva ao <a className="text-link" href={support}>suporte</a>. Também pode reclamar à Autoridade Nacional de Proteção de Dados (ANPD).</p>

      <h2>Mudanças</h2>
      <p>Avisaremos as empresas clientes por e-mail ou no site antes de mudanças relevantes nesta política.</p>
    </>
  );
}
