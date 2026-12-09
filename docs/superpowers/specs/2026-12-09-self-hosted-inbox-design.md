# ZapSpot self-hosted e Inbox com CRM real

Data: 2026-12-09. Estado: aprovado pelo Boni em 2026-12-09; implementação autorizada.

## Objetivo e decisões do Boni

Distribuir o ZapSpot para desenvolvedores e agências HubSpot com conhecimento
técnico. Cada empresa opera sua instância, banco, domínio, app HubSpot, app Meta e
número WhatsApp. Uma agência instala para cada empresa com os ativos pertencentes
à empresa; a proposta não é centralizar clientes no app Meta da agência.

Boni aprovou README de instalação, Inbox opcional e assistente web hospedado na
própria instância, retirando assinatura e Embedded Signup do caminho principal.
Também pediu que o Inbox consulte **e edite** dados reais de Contato, Negócios,
Leads e Empresa dentro do ZapSpot.

## Abordagens consideradas

1. Somente README e CLI: reduz interface de instalação, exige diagnóstico manual.
2. README e assistente na própria instância, com Inbox opcional: reaproveita OAuth,
   provisionamento, escolha de Inbox e atendimento existentes. **Escolhida pelo Boni.**
3. Serviço central da Inob: continua exigindo aprovação para integração de clientes;
   não atende a instalação independente pretendida.

Para CRM, a alternativa de leitura com edição na HubSpot foi apresentada.
Boni escolheu leitura e edição dentro do ZapSpot. A interface existente será
preservada; não se propõe redesenho visual ou reconstrução em outro framework.

## Evidência atual

- Não existe README na raiz; `server/scripts/smoke/README.md` documenta testes
  manuais do piloto, não instalação independente.
- `web/app/page.jsx` e `server/site/index.html` apresentam um produto por assinatura.
- `server/src/routes/zapspot-site.ts` reúne instalação, OAuth, Embedded Signup e
  interfaces comerciais. O billing é opcional no runtime, mas suas rotas e textos
  ainda fazem parte do produto.
- `server/src/routes/web-inbox.ts` já autentica usuários, revalida propriedade do
  contato e oferece histórico, mensagens, modelos e áudio.
- `server/src/adapters/db/postgres-web-inbox.ts` vincula o Inbox a um portal explícito.
- `server/site/inbox.js` tem associações e detalhes de CRM demonstrativos.
- O manifesto HubSpot tem URLs do piloto; o Compose local sobe apenas Postgres,
  enquanto `compose.dokploy.yml` depende de imagens e banco externos.
- O repositório `Possomato/zapspot` permanece privado. Há documentação local
  modificada e diretórios de pesquisa não versionados; preservar esse material.

## Instalação e documentação

O README em pt-BR terá apresentação curta, público, funcionalidades e limitações,
pré-requisitos, início local com adapters fake, implantação com HTTPS, criação e
configuração dos apps HubSpot/Meta, configuração do Inbox, primeiro teste e solução
de problemas. Separar demonstração, teste local e validação com APIs reais.

Manter detalhes extensos em guias locais ligados pelo README. Oferecer um caminho
reproduzível de instalação com Compose, API, worker, web e Postgres; não exigir
Dokploy, Vercel, Neon, GHCR privado ou recursos da Inob. Documentar migrações antes
de iniciar API/worker, persistência do banco e backup/restauração da chave de
criptografia. Manter `.env.example` alinhado ao runtime.

Gerar ou configurar manifestos da HubSpot com a origem da instalação, incluindo
OAuth, URLs de fetch/iframe/imagem, cards e workflows. Verificar que nenhuma URL
funcional aponta ao piloto. Registro do canal e alterações externas são passos
manuais explícitos do administrador; nunca efeitos de um teste automatizado.

## Site e assistente da instância

- A home passa a identificar a instalação e dar acesso à configuração e ao Inbox,
  com indicação quando o Inbox opcional estiver desabilitado.
- Remover preço, contratação, checkout simulado, portal de assinatura, painel
  comercial, webhook Stripe e bloqueios por pagamento do produto distribuído.
- Remover integração Stripe e variáveis/testes exclusivos de cobrança. Preservar
  migrações antigas e dados existentes; não apagar tabelas para fazer a limpeza.
- Reescrever ajuda e páginas legais que afirmem serviço central, cobrança ou
  tratamento de dados pela Inob. A instância identifica o operador configurado e
  não publica compromissos jurídicos em nome dele.
- Manter OAuth HubSpot, provisionamento necessário e seleção de Inbox HubSpot.
- Substituir Embedded Signup por configuração do app Meta da própria empresa.
  O segredo do app vem do ambiente do servidor; o token de usuário do sistema e
  IDs são informados em etapa autenticada do assistente. Não guardar segredos em
  URL, resposta, localStorage ou logs; token persistido cifrado com AES-256-GCM.
- O assistente fica limitado ao administrador da instalação. Proteger início de
  configuração e reconexão por credencial administrativa do ambiente, além da
  sessão OAuth assinada, para não permitir que visitantes configurem a instância.
- Validar token, app e relação entre conta e número antes de persistir. Repetir a
  configuração mantém a mesma conexão. Não trocar silenciosamente o número ativo.
- Documentar configuração do webhook no app Meta e assinatura com o app secret
  dessa instância. Registrar/assinar o número somente por ação explícita do admin.
- Checklist mostra configuração concluída e pendências reais; não afirmar entrega
  ponta a ponta apenas por ter aceitado credenciais.

## Inbox e CRM real

Preservar texto, templates, gravação, histórico, paginação e autorização existentes.
Dados de demonstração ficam exclusivos do modo demo e nunca preenchem dados reais.
O login segue por usuário HubSpot e chave individual, com utilitário/documentação
para geração e revogação; não introduzir SSO ou administração completa de usuários.

Ao selecionar uma conversa, consultar o contato autorizado e suas associações
reais com negócios, leads e empresas. Exibir todas as associações com paginação,
sem escolher arbitrariamente um único negócio. Labels de propriedades enumeradas,
proprietários, pipelines e etapas vêm da HubSpot. Não fixar nomes de pipelines,
IDs de etapas ou propriedades personalizadas do piloto.

Proposta de campos, definida pelo implementador para a aprovação deste desenho:

| Registro | Leitura | Edição |
| --- | --- | --- |
| Contato | nome, e-mail, telefone, proprietário, ciclo de vida | nome, e-mail, ciclo de vida; proprietário somente por gestor |
| Negócio | nome, pipeline, etapa, valor, moeda, fechamento | nome, pipeline, etapa, valor, fechamento |
| Lead | nome, pipeline, etapa, origem quando disponível | nome, pipeline, etapa; origem apenas se o schema permitir escrita |
| Empresa | nome, domínio, telefone, proprietário | nome, domínio, telefone; proprietário somente por gestor |

Telefone do contato permanece em leitura nesta entrega para preservar a identidade
WhatsApp e o vínculo com o histórico. Outros campos não expostos no editor abrem
por link no CRM. Criação, exclusão, mudanças de associações, novos objetos e
workflows de negócio ficam na HubSpot.

Os formulários mostram tipos e opções válidos obtidos do schema, valores atuais,
salvamento explícito, confirmação e erros úteis. Não enviar campos que não foram
alterados. Recarregar após salvar; se houver mudança concorrente desde a abertura
do formulário, avisar antes de substituir os mesmos campos. Não prometer operação
atômica entre leitura e escrita se a API não oferecer controle de concorrência.

Revalidar sessão, tenant e responsável do contato em cada consulta e gravação.
Para registros associados, comprovar no servidor a associação com o contato
autorizado; IDs arbitrários recebidos do navegador não dão acesso. Usuários comuns
editam os campos permitidos no contexto de sua carteira; gestores configurados têm
acesso à carteira do portal e aos campos de proprietário.

Essa é a política do ZapSpot: o token OAuth não reproduz automaticamente todas as
permissões individuais da UI HubSpot. Explicar esse limite no guia de acesso.
Verificar origin nas gravações, usar allowlist de campos e validar no servidor.
Nunca aceitar nome de propriedade ou tipo de objeto arbitrário do navegador.

Falhas em Leads por tier/escopo ficam explícitas no painel e não impedem atendimento.
Ausência de associação, campo vazio, recurso indisponível e falha de consulta são
estados distintos. Dados antigos não podem aparecer como se fossem do contato
recém-selecionado. Manter o comportamento desktop e responsivo existente.

## Arquitetura e compatibilidade

Manter Node/TypeScript, Fastify, Postgres, pg-boss e UI atual. Acrescentar adapter
HubSpot para leitura/edição de CRM e portas pequenas conforme as necessidades
reais; testes usam servidor fake ou adapter fake. Não criar um CRUD genérico.

Usar versões das APIs via ambiente. Antes de implementar, confirmar endpoints,
propriedades, tipos, enums, escopos de escrita, associações e pipelines na
documentação oficial. Os índices HubSpot foram consultados, mas a sublistagem de
APIs retornou erro nesta sessão; ainda não há confirmação completa das rotas novas.
Esse é um pré-requisito técnico da execução, não autorização para supor endpoints.
Adicionar novos escopos somente para as funções entregues e documentar reautorização.

Preservar arquitetura multi-tenant interna, oferecendo uma empresa/portal Inbox
por instalação. Remover dependências de IDs fixos do piloto, sem refatorar os
pipelines de mensagens que já funcionam. Não operar contas reais nesta entrega.

## Validação e critérios de aceite

1. Clone limpo consegue seguir o README e subir a demonstração sem credenciais.
2. Compose e configuração de origem são verificáveis localmente e não dependem
   de recursos privados do autor. URLs antigas não ficam em manifestos executáveis.
3. Testes fake cobrem instalação, reconexão idempotente, rejeição de credenciais
   incompatíveis e ausência de tokens em respostas/logs.
4. Testes de CRM cobrem leitura e gravação nos quatro objetos, opções reais,
   associações múltiplas/paginadas, falta de escopo, registro removido, campos
   inválidos, rejeição de IDs não associados e tentativa de editar outra carteira.
5. Testes existentes de mensagens, assinatura, idempotência e mídia continuam
   passando; executar typechecks, builds e suíte com Postgres descartável.
6. Navegador com fixtures verifica troca rápida de contato, edição/salvamento,
   erro parcial, responsividade e ausência de dados fictícios em sessão integrada.
7. Sem autorização de conta e número de teste para novo aceite externo, informar
   explicitamente que a validação com APIs reais continua pendente.
8. Atualizar arquitetura, smoke tests e status com o comportamento final e
   evidências. Preparar commit/push somente dos arquivos pertinentes.

## GitHub e licença

A atualização do GitHub foi solicitada. A entrega será preparada em branch
`codex/` e publicada como PR draft, preservando o piloto. Não alterar produção nem
fazer deploy. Antes de tornar o repositório público, selecionar uma licença com o
Boni e verificar arquivos/histórico destinados à publicação para segredos e dados
privados. Não publicar relatórios locais, pesquisas, configurações ou credenciais.

Escolha de licença e mudança de visibilidade são etapas de publicação separadas:
o pedido atual autoriza preparar a reformulação e atualizar o GitHub, mas não
define qual licença conceder. O README não afirmará que já existe uma licença
open source enquanto essa escolha não tiver sido concluída.

## Sequência proposta

Primeiro instalação própria, remoção comercial e documentação; depois CRM real e
edição no Inbox; por último validação integrada local e PR. Cada parte deve ficar
testável, mas a entrega solicitada só está completa com as duas partes funcionais.

Fontes consultadas em 2026-12-09:

- https://developers.hubspot.com/docs/llms.txt
- https://developers.facebook.com/documentation/business-messaging/whatsapp/llms.txt
- https://developers.facebook.com/documentation/business-messaging/whatsapp/permissions
- https://developers.facebook.com/documentation/business-messaging/whatsapp/access-tokens
- https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint
