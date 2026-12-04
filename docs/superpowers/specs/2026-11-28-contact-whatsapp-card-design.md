# ZapSpot — carteira por owner e WhatsApp no Contato

## Objetivo

Dois vendedores compartilham um número de WhatsApp e atendem contatos diferentes dentro da
HubSpot. O vendedor abre o Contato, lê o histórico e responde por ali. Quando o responsável
muda no CRM, a carteira acompanha a transferência e o histórico continua no mesmo contato.

## Caminhos considerados

- **Help Desk nativo.** Vale testar com dois vendedores e contatos identificados só pelo
  telefone. Verificar atribuição ao owner, transferência e permissões efetivas de leitura e
  resposta. Reusar o que funcionar. O Help Desk continua sendo uma superfície de triagem.
- **App Card no Contato.** Caminho recomendado para leitura e envio no registro. A HubSpot
  fornece UI Extensions e a identidade assinada do usuário. O ZapSpot usa o histórico já
  persistido e aplica a regra de carteira no servidor.
- **Inbox próprio completo.** Criaria uma segunda fila para o time operar. Fica fora desta
  etapa enquanto um card e os recursos nativos de triagem atenderem ao piloto.

## Primeira entrega

- Card na aba do Contato com últimas mensagens, paginação, situação da janela de atendimento
  e campo de resposta de texto. Estados visíveis de carregamento, histórico vazio, acesso
  negado, indisponibilidade e resultado do envio.
- Um número de teste por portal nesta etapa. O contato e a conta conectada determinam o
  destino no servidor. O card não recebe telefone livre. Contato sem conversa iniciada ou
  fora da janela não permite resposta de texto.
- O owner atual do Contato pode ler e responder. Gestores autorizados por portal podem
  supervisionar e atender contatos sem owner na triagem. Para o piloto, a lista de gestores
  é explícita, com IDs de usuário da HubSpot; sem tela de administração nesta etapa.
- Trocar o owner no CRM preserva o histórico. O novo owner ganha acesso e o anterior perde
  acesso na próxima consulta ou tentativa de envio, salvo se também for gestor autorizado.
  A autorização vale para dados novos buscados no servidor, inclusive ao recarregar um
  card aberto antes da transferência.
- Lead e Negócio entram depois, como outras superfícies para o histórico do Contato
  associado. Negócio com múltiplos contatos exige seleção explícita. Templates, campanhas,
  mídia e automações de workflow ficam para etapas próprias.

## Como funciona

1. O App Card usa `hubspot.fetch()`. O Fastify valida assinatura v3, horário da requisição,
   URL pública canônica, e os IDs assinados de app, portal e usuário. O ID do contato
   indica o registro solicitado e ainda precisa de autorização. Sem contexto válido, negar.
2. A partir do portal autenticado, o backend localiza o tenant e consulta o owner atual do
   contato na HubSpot. Compara o usuário autenticado com o `userId` ativo retornado pela
   Owners API para o `hubspot_owner_id`. Autorização não usa e-mail nem informação de owner
   enviada pelo card. Se a HubSpot estiver indisponível, retornar erro temporário e negar
   acesso até a verificação voltar.
3. O histórico e a janela de atendimento vêm do Postgres, limitados a tenant, contato e
   canal. O card recebe apenas campos de exibição. A interface não recebe payloads brutos.
4. O mini-inbox do card envia direto pela WhatsApp Cloud API, conforme a decisão do Boni.
   O envio revalida autorização e janela no servidor. O Postgres reserva uma única tentativa
   por usuário e chave de envio antes da chamada Meta. Uma resposta ambígua não é reenviada
   automaticamente. O token vem da conexão WABA configurada, e o destino vem do contato
   já roteado. O histórico do ZapSpot reúne as duas direções e é atualizado por consultas
   periódicas. Esta saída não é publicada no Inbox da HubSpot; as entradas existentes podem
   continuar aparecendo lá pelo canal customizado.
5. A proteção do card não revoga permissões em outras superfícies. No piloto, verificar
   acessos ao Inbox e à timeline com os dois vendedores. Se o Inbox compartilhado der
   acesso indevido, restringir essa superfície aos gestores autorizados, preservando
   o atendimento dos vendedores pelo card. Validar as permissões do CRM e da timeline
   separadamente antes de aceitar a carteira como isolada.

## Critérios de aceite

- Dois vendedores, dois contatos e um único número. Cada vendedor lê e responde na própria
  carteira, sem conseguir acessar a outra pelo card nem pelas superfícies liberadas no piloto.
- Um gestor autorizado vê ambos e pode atender a triagem. Troca de owner preserva o histórico
  e invalida nova leitura e novo envio pelo owner anterior.
- Um portal não acessa dados de outro. Requisição sem assinatura válida, com identidade
  conflitante ou com registro fora da carteira é rejeitada.
- Um duplo clique ou retry com a mesma chave não duplica a mensagem. Uma janela fechada
  impede texto livre. Uma resposta à conversa aberta aparece no WhatsApp e no histórico
  do card.
- Verificações locais com fakes e Postgres de teste; revisão do piloto HubSpot com dois
  usuários antes de considerar a etapa concluída.

## Referências oficiais

- [App Cards e objetos suportados](https://developers.hubspot.com/docs/apps/developer-platform/add-features/ui-extensions/extension-points/app-cards/reference)
- [Identidade e assinatura em hubspot.fetch](https://developers.hubspot.com/docs/apps/developer-platform/add-features/ui-extensions/fetching-data)
- [Owners API e diferença entre owner ID e user ID](https://developers.hubspot.com/docs/api-reference/latest/crm/owners/guide)
- [Custom Channels e webhooks de saída](https://developers.hubspot.com/docs/api-reference/latest/conversations/custom-channels/guide)
- [Permissões dos usuários HubSpot](https://knowledge.hubspot.com/user-management/hubspot-user-permissions-guide)
