# ZapSpot — estado atual

Última atualização: 2026-12-09. Escopo atual: WhatsApp Cloud API, Inbox web do ZapSpot e Inbox da HubSpot.
Instagram Direct e Facebook Messenger estão fora desta etapa.

## Onde paramos

**Branch de desenvolvimento com Inbox web, 2026-12-09.** A variante com
Inbox web preserva o assistente self-hosted, a edição de CRM em quatro
objetos, o Compose independente, o README, os utilitários de instalação e a
licença MIT. Boni solicitou que a versão principal seja preparada sem Inbox
web, preservando esta variante em branch de desenvolvimento.
[Guia da variante](self-hosting.md) · [Política do CRM](inbox-crm.md).

**Local:** as fixtures do navegador cobriram edição e recarga dos quatro
objetos, transição entre conversas, falha parcial de Leads e layouts estreito
e desktop. Os 12 testes dos utilitários passaram e os arquivos Compose
e CI foram lidos por parser YAML. Um checkout de verificação instalou as
dependências do servidor com `npm ci`. Docker indisponível neste host.
**Chamadas reais e ponta a ponta:** a reformulação não foi validada em contas
externas. A evidência abaixo se refere ao piloto anterior. **Próximo passo:**
revisar a variante de desenvolvimento e preparar a principal com o Inbox
nativo da HubSpot.

**Piloto migrado para a VPS (Dokploy) em 2026-12-04, aceite pendente.** Origem:
`https://zapspot.pingodeluz.com`. Corte (UTC): worker da Vercel escalado a zero
às 23:35 (`vercel daemons scale worker iad1=0`; fila vazia, 68 eventos Meta, 5
HubSpot, 31 mensagens); Neon exportado às 23:36:17 e restaurado em
`zapspot_piloto` às 23:36:27, com as 10 tabelas principais e os jobs do pg-boss
idênticos ao Neon por hash de conteúdo; API e worker subiram em modo `real` com
o papel `zapspot_app`; `/health`, `/ready` e `/health/sync` em 200. Às 23:58:05
`cutover-callbacks.ts --apply` trocou o `webhookUrl` do canal HubSpot `3718607`
e os overrides do número e da WABA da Meta, confirmados por leitura. O build
HubSpot nº 59 (origem da VPS no card, OAuth e workflows) foi implantado no
portal `52159134`; a confirmação da troca de URL das ações foi feita com
`hs project deploy --force`. O Neon não recebeu nenhuma escrita na janela. A
Vercel segue no ar sem worker e sem tráfego; o Neon fica intacto para rollback.
O callback padrão do app Meta continua num túnel antigo (precedência do número
e da WABA). **Aceite, 2026-12-05 00:02 UTC:** uma entrada real do WhatsApp chegou
pela VPS (evento Meta com assinatura válida, processado; mensagem `inbound`
publicada no Inbox Comercial, um job concluído, sem duplicata) e o usuário a
viu no Inbox Comercial. Uma resposta de texto saiu pela VPS às 00:04:44 e um
modelo às 00:06:48, ambos `outbound`, com wamid, ID da HubSpot e o mesmo thread
da entrada; a Meta devolveu `sent` e `delivered` (o texto também `read`) com
assinatura válida, processados. Os dois envios têm chave de idempotência
`card:`, ou seja, partiram do card do CRM, não do Inbox Comercial; nenhum
evento chegou em `webhook_events_hubspot`. Os recibos ficam em
`webhook_events_meta` (o card lê dali); `messages.status` da saída permanece
`sent` por desenho. Seis jobs concluídos, sem wamid nem ID da HubSpot
duplicados. Às 00:10:15 uma resposta pelo Inbox Comercial chegou ao callback
do canal `3718607` na VPS (evento HubSpot processado), saiu às 00:10:17 com
wamid e recebeu da Meta `sent` e `delivered` com assinatura válida. Nove jobs
concluídos desde o corte; sem duplicata de wamid, ID da HubSpot ou chave de
idempotência. **Workflows, catálogo e anexos, 2026-12-05 00:16–00:21 UTC,
executados pelo Claude no Chrome:** a ação de texto livre (workflow
`1938653853`, reinscrição ligada para repetir o teste) saiu às 00:16:49; um
workflow novo de teste, "ZapSpot teste - enviar modelo" (`1943373179`, gatilho
manual, ligado), carregou o catálogo de modelos da VPS e enviou
`zapspot_atualizacao_chamado_suporte` às 00:19:27. A HubSpot registrou "Ação
bem-sucedida" nos dois. Pelo card saíram imagem PNG, PDF e áudio Opus sintéticos
(00:20–00:21), cada um com anexo. As cinco saídas receberam `sent` e `delivered`
com assinatura válida, processados; 15 jobs concluídos, sem falha; 40 wamids
sem duplicata. **Aceitos na VPS:** entrada, resposta pelo Inbox Comercial,
texto, modelo e anexos pelo card, as duas ações de workflow e o catálogo.
Às 00:24 o usuário enviou foto, PDF e áudio pelo WhatsApp: três eventos Meta
com assinatura válida, processados; o worker baixou os arquivos e gravou os
anexos privados; o card mostrou os três. Como previsto no desenho atual, a
mídia recebida não é publicada no Inbox Comercial (mensagem `inbound` fica
`queued`, sem ID da HubSpot). **Aceite da VPS concluído.**

**Mídia no Inbox Comercial, 2026-12-05 (commit `e351c4e`, imagem do servidor
`sha256:c347fe82…`).** Foto, PDF e áudio recebidos agora sobem como arquivo
privado na Files API da HubSpot (pasta "ZapSpot WhatsApp", ID `229542415449`) e
são publicados no thread com anexo `FILE` (`IMAGE`, `AUDIO`/`VOICE_RECORDING`,
`OTHER`); a legenda vira o texto. Anexos enviados pelo card (não só voz) usam o
mesmo caminho no espelhamento de saída. Retentativas não reenviam arquivo nem
mensagem. O ID da pasta está no `environment` da API e do worker no Compose do
Dokploy (não no `.env`). O escopo opcional `files.write` precisou ser liberado
pelo admin do portal em Aplicativos aprovados → ZapSpot → Permissões de dados e
reautorizado em `/oauth/install`; concedido às 00:54 UTC. **Local:** 167 testes
com Postgres descartável, typecheck e build. **Ponta a ponta no portal de
teste:** imagem, PDF e áudio do card (00:20–00:21) apareceram no Inbox com
prévia, cartão de PDF e player; foto e PDF recebidos às 01:07 foram publicados
(`delivered`, com ID da HubSpot e do arquivo) e aparecem no thread. A HubSpot
aceitou arquivo privado e texto vazio com anexo (a doc não dizia). Áudio
recebido usa o mesmo caminho e não foi reenviado neste teste, a pedido do
usuário. Mídias recebidas antes do deploy (00:24 e 28/11) e saídas do card de
28/11 não foram republicadas. Vídeo não é suportado (só imagem, áudio e PDF).

**Limpeza pós-aceite, 2026-12-05 01:15 UTC.** O backup diário ativo no R2 apontava
para a base `zapspot` (vazia), não para `zapspot_piloto`. Criado agendamento
diário de `zapspot_piloto` (06:00 UTC, prefixo `piloto`, mantém 30) e executado
um backup manual: 1 MB cifrado no R2 às 01:15. Em seguida foram apagados os
dumps cifrados e as chaves de `/home/dev/zapspot-transfer` (pasta vazia; a
montagem no Postgres continua configurada). Ainda existem as bases de ensaio
`zapspot_integrado_ensaio`, `backup_ensaio_origem` e `backup_ensaio_destino`,
sem conexões, e o agendamento inativo de `backup_ensaio_origem`. **Próximo passo:**
limpeza do roteiro (transferência, base de ensaio, depois Vercel e Neon) e o
alerta externo. [Roteiro do corte](superpowers/plans/2026-12-04-vps-cutover-runbook.md).

**Local.** Passaram 161 testes com Postgres isolado, build, typechecks e
verificações sintéticas de atualização do card e do Inbox. O preflight
de origem passou e detectou o caso de URLs divergentes. **Chamadas
isoladas no piloto.** `/health`, `/ready` e `/health/sync` retornaram 200.
Login do Inbox e consulta assinada do card confirmaram 25 mensagens
em comum. As três rotas de workflow rejeitaram chamadas sem assinatura,
e o catálogo assinado consultou a Meta e retornou uma opção. Duas entregas
sintéticas assinadas resultaram em um único evento processado pelo worker
hospedado. O Chrome confirmou carregamento do card após atualizar o registro.

**Próximo aceite.** Confirmar texto nos dois sentidos no endereço
estável, até o recibo da Meta. A execução real dos workflows, a mídia
no Inbox Comercial, o alerta externo e o callback padrão do app Meta
seguem pendentes. [Arquitetura](architecture.md#confiabilidade-e-sincronização-do-piloto).

**VPS avaliada em 2026-12-04.** O acesso SSH do usuário sem sudo confirmou
capacidade atual para um piloto enxuto. O Compose do Dokploy está preparado
para API e worker com imagem pré-compilada e banco gerenciado. O piloto
continua na Vercel. Foi planejada a migração integral, incluindo Postgres
18. A base Neon de teste foi conferida em leitura. O usuário SSH `dev` não
tem acesso ao Docker. Em 2026-12-04, o build do Next passou e o proxy
local confirmou home, Inbox e asset com HTTP 200 e sessão sem login com
401. O Compose com serviço web passou na validação sintática da VPS. O
SSH administrativo exige senha para sudo. Foi criado o projeto isolado
ZapSpot Piloto no Dokploy, sem serviços. Os registros DNS de
`zapspot.pingodeluz.com` e `painel.pingodeluz.com` apontam para a VPS.
O domínio do painel foi configurado com Let's Encrypt; uma chamada HTTPS
validou o certificado e retornou 200. No painel seguro, foi criado um
PostgreSQL 18.7 vazio, com volume persistente e sem porta externa publicada.
Consulta no próprio banco confirmou 60 conexões máximas, `shared_buffers` de
128 MB e `work_mem` de 4 MB. As 60 conexões dão margem aos pools atuais da
API e do worker; monitorar memória e ocupação. O banco ainda está na rede
compartilhada do Dokploy e usa o usuário inicial administrativo: isolamento
de rede e papel de aplicação menos privilegiado seguem pendentes. Não há
destino S3 configurado para backups externos. Foi criado o bucket privado
`zapspot-piloto-backups` no R2; uma credencial restrita ao bucket e ao IP da
VPS foi criada e testou conexão com sucesso no Dokploy. Uma primeira credencial
exposta no registro da sessão foi revogada; a substituta foi testada com
sucesso. O usuário informou que guardou a chave de criptografia fora do painel.
O destino criptografado foi salvo e o backup diário está ativo, sem limite de
retenção configurado. Um backup manual do banco vazio chegou ao R2. Em ensaio
separado, um registro sintético foi salvo no R2 e recuperado em outra base;
consulta confirmou seu conteúdo. Ainda falta monitorar o primeiro ciclo
agendado. A base Neon integrada foi exportada
para arquivo criptografado na VPS e restaurada em `zapspot_integrado_ensaio`.
Os conjuntos de IDs de 13 tabelas do piloto e de jobs/arquivo do pg-boss,
bem como os bytes dos anexos, coincidiram com a origem na comparação pontual.
Um erro de pipe na listagem do dump foi diagnosticado e corrigido; a
restauração terminou sem erro. A credencial temporária de leitura do Neon foi
removida da VPS. A montagem temporária de transferência e o dump cifrado de
ensaio ainda estão na VPS e devem ser removidos ao concluir os testes; a chave
temporária está no mesmo diretório restrito, portanto essa cópia não substitui
backup externo. O Dokploy recusou build a partir da pasta do usuário; as
imagens passam a ser geradas fora da VPS. O projeto virou repositório git e
foi publicado no repositório privado `Possomato/zapspot` (conta pessoal; o
repositório local usa essa conta para autor e credencial). O workflow
`.github/workflows/images.yml` publica `zapspot-server` e `zapspot-web`
(linux/amd64) no GHCR, com digest no resumo da execução. A primeira execução
passou nos dois builds. Digests do commit `8d749e0`:
`ghcr.io/possomato/zapspot-server@sha256:faf9092a11809f19bb1493d5fc7703e21fce0faacd7f112816dd59ebe547aeb1`
e `ghcr.io/possomato/zapspot-web@sha256:634d17530c959876d8bc202cecf79574e5c7a9bb1997b7769c398ad8155cb09f`.
Build e typecheck do servidor passaram localmente. No Dokploy: o registry
`ghcr.io` foi cadastrado pelo usuário com token só de leitura; o serviço
Compose "ZapSpot Release" recebeu o Compose de release com os digests acima
fixados (web, api e worker; api e worker na `dokploy-network` para alcançar o
Postgres) e as variáveis de homologação sem segredos (`META_CLIENT_MODE` e
`HUBSPOT_CLIENT_MODE` em `fake`, `PUBLIC_BASE_URL` no domínio da VPS); o
domínio `zapspot.pingodeluz.com` → `web:3000` com Let's Encrypt foi criado. No
Postgres, o papel `zapspot_app` (sem superusuário, sem senha ainda) passou a
ser dono dos 110 objetos de `public` e `pgboss` em `zapspot_integrado_ensaio`,
com `CONNECT` revogado de `PUBLIC` nessa base. O usuário definiu a senha e
preencheu os segredos (a Vercel não devolve variáveis sensíveis; vieram do `.env`
local, e não há confirmação de que a `ENCRYPTION_KEY` é a mesma da Vercel). O
primeiro deploy falhou por falta de `HUBSPOT_CHANNEL_WEBHOOK_SECRET`; após incluí-la,
o segundo deploy subiu web, api e worker. A VPS baixou as imagens privadas do
GHCR e o certificado Let's Encrypt foi emitido. De fora da VPS, `/health`,
`/ready` e `/health/sync` retornaram 200 e a home 200; o log do worker
mostra adapters `fake` e nenhum erro. Para o Inbox, o código exige card, mídia e templates, que só existem com
Meta e HubSpot em modo `real`. Por decisão do usuário, a API da homologação
roda em `real` (portal 52159134, app 56758508, usuário HubSpot 100974311
como atendente; chave guardada só localmente, fora do git) e o worker é
forçado a `fake` no Compose (também sem card, mídia e Inbox), para que jobs
copiados não saiam para fora. Após o terceiro deploy, de fora da VPS:
`/health`, `/ready`, `/health/sync`, `/inbox` e os assets retornaram 200 e
a sessão sem login 401; o worker registrou adapters `fake`. A API em `real`
pode enviar template pelo Inbox se alguém usar o botão: não enviar pela
homologação. A rede do Postgres continua compartilhada (`dokploy-network`).
O teste do Inbox web foi dispensado pelo usuário: o que importa é a HubSpot.
**Corte preparado em 2026-12-04, não executado.** O branch `cutover/vps-origin`
troca a origem do app HubSpot nos quatro manifestos; `verify-hubspot-origin.ts`
e `hs project validate --account 52159134` passaram, sem upload. O script
`server/scripts/smoke/cutover-callbacks.ts` leu o estado real: canal HubSpot
`3718607` e overrides do número e da WABA na Vercel; callback padrão do app
Meta num túnel antigo, sem efeito pela precedência. A VPS respondeu 200 ao
desafio de verificação da Meta. O `.env` do corte foi montado localmente, fora
do git, a partir da mesma fonte usada para configurar a Vercel; a
`ENCRYPTION_KEY` coincide. O worker da Vercel para com `vercel daemons scale
worker iad1=0` (CLI recente). HubSpot, Meta e Vercel seguem intocados. Próximo
passo: combinar a janela e seguir o roteiro do corte. A rede exclusiva do
Postgres fica para depois do aceite (o Postgres do Dokploy roda como serviço
Swarm e exige rede overlay `attachable`).
[Roteiro do corte](superpowers/plans/2026-12-04-vps-cutover-runbook.md) ·
[Plano de migração](superpowers/plans/2026-12-04-full-vps-migration.md).

**Card do CRM recuperado no portal de teste em 2026-12-04.** O túnel anterior
retornava NXDOMAIN. O build nº 56 aponta para um novo túnel temporário e está
implantado no portal 52159134. O build nº 57 atualizou o título do card de
Contatos, Negócios e Empresas para **Zapspot**, conferido no Chrome em um
contato de teste. O build nº 55 foi bloqueado pelo escopo legado
`files`. O manifesto e o onboarding agora usam `files.write` para o upload
opcional de áudio no Inbox.

**Local.** Build e typecheck do card passaram. **Chamada isolada.** O
`/health` público respondeu HTTP 200 e a rota de histórico sem assinatura
retornou 401. **CRM.** Após recarregar o registro de teste no Chrome, o
card mostrou quatro mensagens e o compositor. O aceite desta recuperação
cobriu a leitura do histórico.

**Webhook de entrada da Meta, 2026-12-04.** O callback específico do número de
teste ainda apontava para um host sem DNS e a mensagem relatada não estava no
Postgres do piloto. A Meta confirmou por leitura que o número usa o túnel atual.
O desafio público passou, o POST assinado vazio retornou 200 e o POST sem
assinatura retornou 401. **Ponta a ponta.** Uma nova mensagem de teste chegou
com assinatura válida, foi processada pelo worker, apareceu no card no Chrome
e abriu a janela de atendimento. A origem foi migrada no release acima.

**Espelhamento de templates no Inbox Comercial recuperado em 2026-12-04.**
O worker agora inclui templates aceitos ao processar o contato autorizado
do piloto. A migração de voz pendente foi aplicada no Postgres do piloto e o
worker foi reiniciado com o build local. **Local.** O teste de regressão
confirmou o filtro por contato e uma única publicação. **Piloto.** A
Conversations API retornou HTTP 200 para o template que estava pendente e
para a entrada de texto, com ambos na mesma conversa. O worker publicou a
cópia no Inbox sem novo envio à Meta. Mídias antigas e textos anteriores sem
publicação seguem no histórico do card. Próximo passo para ampliar a paridade:
validar mídia e decidir se o piloto precisa de migração do histórico.

**MVP do Inbox web disponível localmente em 2026-12-04.** O site é a tela principal
dos vendedores no desenho do piloto. A rota `/inbox` oferece acesso individual,
carteira por proprietário do contato, histórico e envio de texto, modelos e gravação
com prévia. Reusa o histórico e os serviços do card. Com a configuração de Inbox
ativa, o worker publica texto e templates no Inbox da HubSpot e pode publicar notas
de voz em uma pasta privada autorizada. O fluxo de saída que já existia no Inbox da
HubSpot continua disponível. O MVP não sincroniza atribuição ou fechamento entre telas.

**Painel visual do CRM.** O Inbox exibe cards recolhíveis de Contato, Negócios, Leads
e Empresa para a conversa aberta. No desktop ficam na coluna direita. Em tela estreita,
abrem por **Dados do CRM**. A demonstração usa registros fictícios por conversa, e a
sessão integrada só mostra nome e telefone já disponíveis. A interface está em leitura.
O navegador local confirmou o layout desktop, a troca de contato, o estado sem negócio
e a navegação em tela estreita. Para a etapa funcional, validar as associações e as
propriedades editáveis no portal de teste antes de habilitar escrita na HubSpot.
Os nomes dos quatro tipos de registro abrem seus detalhes em nova aba na demonstração.
O navegador confirmou os quatro destinos e abriu um negócio com etapa e valor. Na
sessão integrada, o nome do contato abre seu registro na HubSpot quando a URL está disponível.
O Inbox usa fundos neutros cinza e branco, com verde nos botões e indicadores.
A paleta foi conferida no navegador local com uma conversa aberta.

**Local.** Passaram 157 testes com Postgres isolado, os typechecks e o build. O navegador
conferiu login, conversa, texto e template na demonstração. Uma requisição HTTP local com
áudio sintético confirmou download autenticado, rejeição em janela fechada e repetição
sem duplicata. As chamadas da HubSpot e da Meta usaram adapters ou servidores fake.

**Próximo aceite ponta a ponta.** No portal e número de teste, habilitar os usuários
autorizados e `files.write` para o espelhamento opcional de voz. Receber texto para abrir a
conversa, gravar pelo microfone do navegador, confirmar uma única entrega na Meta e
conferir a reprodução no mesmo thread da HubSpot. A captura ao vivo, o OAuth com
`files.write` e a renderização do arquivo privado no Inbox ainda não foram validados.
Áudio recebido aparece no site e no card. O espelhamento de mídia recebida à HubSpot
fica pendente. [Roteiro do Inbox web](../server/scripts/smoke/README.md#inbox-web-do-zapspot).

**Fase 3 validada ponta a ponta para texto no ambiente de teste em 2026-11-28.** Uma mensagem
real do WhatsApp chegou ao Inbox Comercial da HubSpot pelo ZapSpot. A resposta foi enviada
pelo inbox e a Meta confirmou a entrega com um webhook assinado de status `delivered`.

| Etapa | Situação |
| --- | --- |
| Fase 1 — base | Aprovada. Fastify, migrations do Postgres, webhooks e fila pg-boss. |
| Fase 2 — texto | Aprovada. Entrada e saída de texto com idempotência, verificadas com adapters fake. |
| Fase 3 — APIs reais | Teste real de texto aprovado nos dois sentidos. Adapters reais opt-in, workers, tokens HubSpot criptografados e scripts manuais. Os modos padrão seguem em `fake`. |

## O que já foi verificado

- **HubSpot, 2026-10-12:** os testes manuais registraram o canal, conectaram uma conta ao inbox
  e publicaram uma entrada simulada diretamente pela API. O manifesto usa `2026.09` e passou
  no `hs project validate` após receber `permittedUrls`. Upload, deploy e instalação atuais
  precisam ser conferidos no ambiente de teste.
- **WhatsApp, 2026-10-12:** a API aceitou um envio, mas a entrega não se confirmou. O roteiro
  registra `131047` para texto livre fora da janela de 24 horas e `130497` ao tentar enviar
  um template para um destinatário brasileiro com a conta de teste.
- **WhatsApp ↔ HubSpot, 2026-11-28:** uma conversa iniciada pelo WhatsApp autorizado abriu a
  janela de atendimento, apareceu no Inbox Comercial do portal de teste `52159134` e recebeu
  uma resposta enviada pelo canal ZapSpot. O Postgres registrou a publicação inbound com ID
  da HubSpot e a resposta outbound com `wamid`. A Meta confirmou `sent` e `delivered`.
  A entrega foi confirmada pelo evento da Meta. A visibilidade no aparelho ainda não foi
  confirmada pelo Boni.
- **Local, 2026-11-28:** Postgres 16 instalado via Homebrew e iniciado em loopback. Migration
  aplicada em `zapspot` e no banco separado `zapspot_test`. Passaram 114 testes, os dois
  typechecks e o build. Corrigida a importação de `pg` que impedia o Node de carregar o build.
  O servidor compilado respondeu ao `/health` e ao desafio local do webhook Meta em modo
  fake. A porta 3000 já tinha outro processo Node e o teste local usou a 3101.

## Próxima sessão

**Mídia no card de Contatos.** O seletor do ZapSpot usa armazenamento privado,
pois a prova do seletor nativo disponibilizava os arquivos no Gerenciador de
Arquivos do portal. O upload binário usa o endpoint do ZapSpot. A interface usa
`hubspot.fetch` apenas para metadados e comandos.
O [plano de implementação e testes](superpowers/plans/2026-11-28-contact-whatsapp-media.md)
registra as evidências. Em 2026-11-28, o build nº 24 foi implantado no portal de teste
com envio e recebimento de JPEG/PNG, MP3/OGG Opus e PDF com `WHATSAPP_MEDIA_ENABLED`.
O seletor privado abre a partir do card, com limite de 16 MB por arquivo e 5 MB
para foto. A seleção prepara o rascunho, e o botão Enviar cria a mensagem e o job
na mesma transação. Os bytes ficam no Postgres e a abertura do link revalida a
carteira. A migration de rascunhos foi aplicada nos bancos locais. No banco do
piloto, conceder SELECT, INSERT, DELETE e UPDATE na coluna ID ao papel do servidor
foi necessário porque a migration rodou com outro papel.

Com a Meta real, foram recebidos áudio, foto e PDF e os três apareceram no card.
A foto e o player abriram no Chrome. O PDF recebido foi baixado pela URL autenticada
do histórico e conferido pela resposta HTTP. No envio, o PDF sintético de 1,10 MB
percorreu o seletor e o botão Enviar no Chrome. Foto e áudio sintéticos foram
enviados pelas mesmas rotas assinadas após a recuperação do túnel. O webhook
assinado confirmou entrega dos três tipos, e o download no histórico foi
comparado byte a byte com os arquivos originais. A Meta e a HubSpot confirmaram
os novos callbacks por leitura da API. Passaram 128 testes com Postgres separado,
build e typecheck. Mídia no Inbox Comercial nativo segue fora deste aceite.
Em 2026-12-04, a pesquisa documental não encontrou um ponto de extensão para gravar
no editor do Inbox. O caminho documentado ali é anexar um áudio pronto, mas o registro
do canal de teste não declara `FILE` e o worker de saída atual exige texto. A próxima
prova é habilitar apenas anexo de áudio em um canal isolado de teste e verificar se a
HubSpot entrega o anexo sem texto e se o servidor consegue ler o arquivo de teste.
Se a equipe operar no Help Desk, o SDK documenta `openIframeModal` na barra lateral
do ticket. A resolução da conversa e a captura pelo microfone ainda precisam de teste
nesse local. O espelhamento de saída atual cobre somente texto. Ver arquitetura.

O build nº 26 está implantado com fotos em miniatura no balão, player de áudio
e leitor PDF.js em janelas sobre o registro, além do botão Gravar áudio. Os
anexos continuam associados à conversa e a abertura revalida a carteira.
O Chrome mostrou as miniaturas, reproduziu o áudio sintético e rendeu a página
do PDF com PDF.js. A delegação de microfone foi verificada por consulta à
política do iframe, sem acessar o dispositivo. A janela do gravador abriu no
CRM e o teste com WebM sintético confirmou conversão FFmpeg para OGG/Opus e
inclusão no rascunho pelas rotas assinadas. FFmpeg no PATH é necessário quando
o navegador grava em WebM. Typecheck, build e 128 testes com Postgres passaram.
Para fechar o teste do gravador, falta Boni permitir o microfone no Chrome,
gravar um trecho real, ouvir a prévia e enviá-lo ao número de teste.

No build nº 28, **Escolher arquivo** abre diretamente o seletor do computador.
O FileInput experimental entrega os bytes ao card, que envia partes de 512 KiB
ao endpoint assinado e monta o rascunho no Postgres. A migration de partes foi
aplicada nos bancos locais, com SELECT, INSERT e DELETE ao servidor no piloto.
O Chrome confirmou seleção e montagem de um PDF fictício de 1,10 MB sem modal.
Passaram 129 testes, build e typecheck. O build nº 27 também testou o Iframe
experimental dentro do compositor usando a página real do gravador, mas a
HubSpot bloqueou sua renderização. O gravador continua na janela do card.

O build nº 29 publicou o gravador compacto no portal de teste. O clique em
Gravar áudio solicita o microfone assim que a janela abre. Depois de parar,
o atendente pode ouvir, regravar ou enviar na própria janela. A gravação tem
uma autorização dedicada ao contato e à sessão. O servidor revalida acesso
e janela de atendimento e usa a fila de mídia idempotente. A janela solicita
fechamento ao HubSpot após a aceitação da Meta e o card recarrega o histórico
sem apagar o texto digitado. Em falha, o player da gravação permanece aberto.
Passaram 130 testes com Postgres. Um teste de interface com microfone simulado
cobriu gravação, prévia, envio e sinal de fechamento. Pela rota do gravador,
um WebM sintético foi convertido e o webhook da Meta confirmou entrega.
A captura ao vivo e o fechamento automático ainda precisam de uma conferência
no Chrome com a permissão do microfone do atendente.

Em 2026-11-28, o build nº 32 centralizou **Escolher arquivo**, **Gravar áudio**
e **Enviar** na mesma linha, acima do campo de texto. O typecheck local passou.
O deploy no portal de teste foi concluído e o alinhamento foi conferido no Chrome
no registro de contato.

Em 2026-11-28, o objeto Leads (`0-136`) foi ativado no portal de teste
`52159134` e a lista **CRM > Leads** abriu no Chrome. O build nº 35 publicou
o mini-inbox em Contatos e Negócios (`crm.record.tab`) e o cartão **ZapSpot
WhatsApp para Leads** (`crm.preview`, única localização aceita pelo build
para Leads). Os cartões consultam as associações pelo SDK da HubSpot,
abrem a conversa quando há um único contato e pedem seleção explícita
quando há mais de um. Histórico, mídia, envio e autorização por contato
continuam na mesma rota do mini-inbox. O typecheck local e o deploy passaram.

A conta de teste reautorizou os escopos de Leads e Negócios. Os cards
foram adicionados aos layouts padrão da prévia de Leads e da Visão geral de
Negócios. Em 2026-11-29, o túnel anterior deixou de resolver. O build nº 36
publicou a nova origem de teste. O health check público retornou 200 e a rota
do card sem assinatura retornou 401. Typecheck e deploy passaram.

No Chrome, o lead de teste abriu automaticamente o histórico do contato
associado. O negócio de teste, com dois contatos, exigiu uma escolha antes
de mostrar o histórico. Após selecionar o mesmo contato, os dois cards
mostraram mensagens, controles de mídia e o campo de resposta. Essa conferência
usou o histórico existente. A sincronização dos callbacks de teste com a
nova origem e uma nova troca de mensagens ponta a ponta seguem pendentes.

Em 2026-11-29, o build nº 37 incluiu Empresas no card **ZapSpot WhatsApp**
da coluna central, com o mesmo seletor de contatos associados e escopo
`crm.objects.companies.read`. Typecheck e deploy no portal de teste passaram.
A permissão foi concedida e o card foi adicionado à Visão geral padrão.
No Chrome, a empresa de teste mostrou a instrução de associar um contato
enquanto estava sem contatos. Após a associação, o card abriu automaticamente
o histórico existente, com controles de mídia e campo de resposta.
Próximo passo: validar uma nova troca ponta a ponta depois de atualizar
os callbacks da conta de teste.

Em 2026-11-29, foi implementado o esquema de nove propriedades ZapSpot
para Contatos, Leads, Negócios e Empresas. O piloto de valores roda apenas
para um contato configurado, consulta o histórico existente e atualiza os
campos alterados em ciclos de 15 segundos no build local atual. Para mensagens de entrada, usa
a data de registro disponível no histórico. A cópia de texto é opcional.
O build 38 publicou o escopo condicional. Após liberação na governança e
reautorização, o grupo e as nove propriedades de Contatos foram criados no
portal de teste. O servidor do piloto carregou o histórico de um contato.
A leitura pela API confirmou as nove propriedades definidas, oito com
valor, dez linhas no resumo e situação aguardando cliente, com a espera
pela equipe vazia. Build e testes passaram. Após normalizar a comparação
de data e hora, duas sincronizações seguidas do contato real fizeram zero
escritas redundantes. Em teste local com HubSpot simulado, uma nova mensagem
abriu a espera pela equipe e a resposta limpou a espera, atualizou a
situação e calculou o tempo da primeira resposta. Próximo passo:
validar a atualização com uma nova troca de mensagens após sincronizar os
callbacks e, depois, provisionar Leads, Negócios e Empresas com os acessos
de esquema correspondentes e uma regra para múltiplos contatos.
Ver o [roteiro de validação](../server/scripts/smoke/README.md#propriedades-zapspot-no-crm).

O build nº 41 atualizou **ZapSpot · Enviar template de WhatsApp** no catálogo
de workflows de Contatos do portal de teste. A descrição e a remoção do
campo **Aguardando equipe desde** foram conferidas no editor. A ação lista templates de utilidade aprovados,
sem variáveis ou componentes interativos, com busca e trecho de prévia.
A ação recebe apenas o template selecionado e usa o contato inscrito.
O workflow define condições e atrasos. O worker revalida consentimento,
destinatário e template, deduplica cada execução e retorna o resultado por callback.
O envio automatizado aparece no histórico sem encerrar a espera pela equipe.
Em teste local passaram assinatura, elegibilidade, filtragem de catálogo,
consentimento e deduplicação. Na conta WhatsApp de teste foi criado o
template `zapspot_atualizacao_chamado_suporte`, em português do Brasil,
categoria utilidade. A primeira consulta após a criação mostrou revisão
pendente. No editor de teste, a ação foi localizada em Aplicativos integrados
e o formulário aberto. A lista de mensagens aprovadas estava vazia, com o
template ainda em revisão. O workflow de validação ficou desativado.
O worker foi habilitado apenas no
portal de teste. O endpoint de catálogo respondeu 200 a uma consulta de
teste assinada e 401 à consulta sem assinatura. O contato de validação
do mini-inbox não tem opt-in registrado para este disparo. O escopo
`automation` foi liberado e a reautorização foi concluída no portal de
teste. A instalação ativa recebeu os tokens atualizados no armazenamento
criptografado do worker. Na checagem seguinte, o template continuava em
revisão e nenhum contato do portal tinha opt-in registrado. Próximo passo:
confirmar aprovação na Meta, selecionar um destinatário da conta de teste
com opt-in confirmado e validar o callback e a entrega. Nenhuma mensagem
de workflow foi enviada.

O build nº 43 publicou **ZapSpot · Enviar texto livre no WhatsApp** para
workflows de Contatos e o campo **Mensagem** foi conferido no editor.
A ação aceita texto digitado, sem template. O worker consulta a janela
de 24 horas da conversa ao reservar o envio, respeita opt-out registrado
e retorna `ignored/window_closed` se a janela estiver fechada. A ação
usa a mesma fila, deduplicação, histórico e callback da ação de template.
Passaram 115 testes locais, incluindo janela fechada, opt-out, janela
aberta, duplicação e validação de conteúdo. O Postgres aceitou o plano
da consulta sem escrita e o endpoint público rejeitou requisição sem
assinatura. O workflow de teste segue desativado e o envio real ainda
precisa de validação com uma nova mensagem recebida na conta de teste.
Em 2026-12-04, o guia oficial da HubSpot confirmou que a ação nativa de workflow
seleciona templates publicados para automação. O guia não documenta um campo de
texto livre nessa ação. A comparação foi documental, sem envio pelo canal nativo.
[Guia de workflows com WhatsApp](https://knowledge.hubspot.com/templates/use-whatsapp-message-templates-in-hubspot#send-a-whatsapp-message-in-a-workflow).

### Templates manuais no card

Em 2026-11-30, o card ganhou o botão **Escolher template**, que carrega o
catálogo paginado da WABA do canal e mostra a prévia completa antes de
**Enviar template**. A versão atual usa os templates de utilidade aprovados
com corpo e rodapé em texto, sem variáveis ou botões, como nos workflows.
O seletor aparece na janela aberta e em destaque na fechada. O envio exige
consentimento registrado, acesso à carteira e o mesmo conteúdo aprovado
que foi exibido na prévia.

O envio manual guarda o texto, o autor e o identificador da Meta. A mesma
solicitação não dispara duas mensagens. O template não prorroga a janela
de 24 horas nem libera texto livre. O espelhamento existente do Inbox
cobre texto livre. Foram verificados o build, os typechecks, a validação
do projeto HubSpot para a conta de teste e 151 testes com Postgres, incluindo
envio com janela fechada, alteração da prévia, autorização e idempotência.

Em 2026-12-01, o build 53 foi publicado no portal de teste `52159134` com
uma nova origem HTTPS temporária para o card. O túnel anterior deixou de
resolver. Em chamada pública assinada para o registro de teste, o card e
o catálogo responderam 200 e retornaram um template aprovado com prévia.
A mesma rota sem assinatura retornou 401.

O build 54 e o backend do piloto permitem usar o telefone do CRM para o
primeiro template. Após o atendente confirmar no card uma autorização já
recebida do contato, o ZapSpot vincula o número e registra a data e o
usuário responsável. O servidor relê o telefone do CRM, recusa conflitos
de vínculo e preserva opt-outs existentes. O Postgres local do piloto
recebeu a migração de auditoria e a migração de tabelas de billing que
estava pendente. O modo de pagamento do piloto continua desligado.

**Local.** Passaram 154 testes com Postgres separado, build e typecheck do
card. Os testes cobrem envio simulado na janela fechada, cadastro
concorrente, destinatário alterado, número já vinculado e opt-out.
**Chamada isolada.** A rota pública assinada retornou o template aprovado
e o telefone a confirmar. A confirmação de um número divergente retornou
409. **Chrome.** No registro com telefone no CRM e sem vínculo anterior,
o build 54 mostrou o seletor, a prévia e a confirmação de autorização com
o número correto. Na página, o envio ficou desabilitado antes da confirmação.

Próximo passo: usar um contato de teste com opt-in verificável, confirmar
a autorização no card e validar a entrega pelo recibo da Meta. As ações de
workflow ainda apontam para o túnel anterior e os callbacks do Inbox e da
Meta precisam ser conferidos antes do próximo teste ponta a ponta.

## Histórico do site e da instalação anterior

Esta seção registra testes anteriores à instalação self-hosted. Para o fluxo
atual desta branch, use o [guia de instalação](self-hosting.md).

Em 2026-11-29, a página de produto, o checkout simulado e o onboarding
passaram a ser servidos pelo Fastify. A logo SVG oficial está na página
do produto, no checkout e no onboarding, e o ícone SVG é o favicon.
O ícone quadrado foi convertido para PNG de 512 × 512 para o campo
`logo` da HubSpot. O build 44 foi publicado no portal de teste e a
miniatura do app instalado carregou no navegador. A demonstração não
coleta dados de pagamento. No navegador, passaram a
prévia de conversa e workflow e o percurso de checkout até a instalação
simulada. A página foi conferida em largura de celular.

O onboarding real está restrito a portais de teste cadastrados no ambiente.
O fluxo OAuth valida estado e portal, armazena tokens criptografados e
consulta no Postgres se a HubSpot e o canal WhatsApp estão conectados.
O botão abriu a seleção de contas real da HubSpot para o app de teste.
A troca de código e a tela pós-autorização foram verificadas com doubles.
O modo local de demonstração está disponível via `npm run preview:site`.

**Onboarding público (2026-12-05, fases 1–3 implementadas localmente).**
Com `HUBSPOT_SITE_ALLOWED_PORTALS=*`, o OAuth enfileira o provisionamento
de Contatos, Empresas, Negócios e da pasta de arquivos por portal. O
Embedded Signup v5 conecta um número por portal, verifica a relação entre
número e conta Meta e preserva o PIN cifrado em uma reserva inativa até o
registro ser confirmado. A etapa seguinte vincula o número ao Inbox escolhido,
recupera contas de canal já criadas e exibe o checklist. Respostas do Inbox
usam o token da conexão do tenant. Uma revogação do refresh HubSpot suspende
o portal até nova instalação. Um HTTP 401 em envio Meta suspende a conexão
até nova autorização do mesmo número.

- **Local.** 187 testes passaram com Postgres e pg-boss descartáveis, APIs
  simuladas, migração up/down/up, typechecks e builds do servidor e do site. O fluxo de
  cobrança sandbox envia um portal sem assinatura para `/conta` antes do
  WhatsApp. O job de provisionamento nasce no callback, independente da
  cobrança. O proxy Next devolveu HTTP 200 para a página e o JavaScript.
- **Entrada pelo site.** A página inicial destaca “Iniciar instalação” e
  antecipa quem precisa autorizar a HubSpot e a Meta. A tela de instalação
  reforça os requisitos antes do OAuth. O Chrome, no perfil Gabriel, confirmou
  o caminho da página inicial do Next até a tela de autorização do Fastify.
  Passaram 187 testes com Postgres descartável, typecheck do servidor e os
  builds do servidor e do site. A mudança está na branch local.
- **Páginas de ajuda (Tarefa 14, parcial).** O site Next ganhou
  `/ajuda/instalacao` e `/ajuda/suporte`, e o manifesto aponta
  `documentationUrl` e `supportUrl` para elas; `verify-hubspot-origin.ts`
  passou a conferi-las. Local: 188 testes com Postgres descartável, typecheck,
  build do Next (as duas rotas estáticas), `verify-hubspot-origin.ts` com a
  origem da VPS e `hs project validate --account 52159134`. Sem upload nem
  deploy. `distribution` segue `private` (depende do AUP e do tier). As portas
  locais `3103`/`3104` continuam nos `redirectUrls` porque o roteiro de smoke
  ainda as usa.
- **Chrome.** No perfil Gabriel, a demonstração com OAuth e SDK da Meta
  simulados completou a escolha do Inbox Comercial e exibiu
  “Canal WhatsApp conectado”. Nenhum portal real foi alterado.
- **Chamadas isoladas.** Somente documentação pública da HubSpot e da Meta.
  Nenhuma chamada autenticada de setup ou mensagem.
- **Ponta a ponta.** Pendente com segundo portal HubSpot de teste e um número
  Meta de teste separado. O manifesto segue `private`. Para abrir a distribuição,
  confirmar o tier HubSpot, o AUP, as páginas reais de suporte, as permissões
  Meta. A criação automática de propriedades para Leads
  continua pendente de confirmação do escopo. Card segue com inserção manual
  no layout. A execução de workflows segue limitada à configuração do piloto.
- **Fase 0 feita pelo Claude no Chrome, 2026-12-05.** App Meta ZapSpot
  (`1585311196219909`), Login do Facebook para Empresas: "Entrar com o SDK do
  JavaScript" ligado, domínio `https://zapspot.pingodeluz.com/` permitido,
  URI `https://zapspot.pingodeluz.com/onboarding/whatsapp` válida (HTTPS e modo
  estrito já ligados); conferido após recarregar. Configuração criada do modelo
  "cadastro incorporado com token de expiração em 60 dias": `config_id`
  `1462575196943547`. **O token do cliente expira em 60 dias**: o 401 já
  suspende a conexão, mas falta renovação ou aviso antes do vencimento.
  Callback padrão do app (objeto `whatsapp_business_account`) trocado do túnel
  antigo para `https://zapspot.pingodeluz.com/webhooks/meta` via
  `POST /{app-id}/subscriptions` com token de app; a Meta validou o verify
  token na VPS e a leitura confirmou os mesmos 10 campos. Segundo portal de
  teste criado na conta de desenvolvedor `52159124`: "zapspot onboarding
  teste", **`52417637`**, Enterprise de avaliação até 2027-03-05.
  `META_APP_ID` e `META_EMBEDDED_SIGNUP_CONFIG_ID` estão no `.env` local.
  Continuam com o Boni: verificação do negócio e App Review da Meta, AUP e
  decisão de tier da HubSpot.
- **Deploy na VPS, 2026-12-05 13:46 UTC (pelo Claude no Chrome).** No terminal
  do Postgres do Dokploy, as migrações `1760284195000_tenant_setup` e
  `1760284196000_meta_registration_pending` foram aplicadas em
  `zapspot_piloto` numa transação com `set role zapspot_app` (dono confirmado)
  e registradas em `pgmigrations`. A conexão Meta do piloto já tem token
  próprio (`access_token_enc`), necessário porque o servidor não lê mais
  `META_ACCESS_TOKEN`. Compose "ZapSpot Release" com as imagens do commit
  `98816c6` (`zapspot-server@sha256:8a977757…`, `zapspot-web@sha256:2e648266…`)
  e `ZAPSPOT_INBOX_AUDIO_MIRROR_PORTAL=52159134` explícito em API e worker.
  Environment: `HUBSPOT_SITE_ALLOWED_PORTALS=52159134,52417637`, `META_APP_ID`,
  `META_EMBEDDED_SIGNUP_CONFIG_ID` e `HUBSPOT_OAUTH_API_VERSION=2026-09`.
  Deploy concluído em 16 s; worker `healthy` com adapters `real`. De fora:
  `/health`, `/ready`, `/health/sync`, `/`, `/onboarding`, `/ajuda/instalacao`,
  `/ajuda/suporte` e `/site/whatsapp-signup.js` em 200. Regressão do piloto
  (entrada, resposta, card, workflow) ainda não refeita.
- **Bloqueio da Tarefa 15.** A tela de OAuth mostrou `52417637`
  desabilitado, e a Distribuição do app recusa adicionar contas: "Você não pode
  instalar este aplicativo em uma conta diferente porque está em uma conta de
  teste de desenvolvedor". O projeto `zapspot` (app `56758508`) vive no portal
  de teste `52159134`, então só instala nele. Para qualquer instalação de fora
  (e para a distribuição `marketplace`), o app precisa existir na conta de
  desenvolvedor `52159124`: novo app ID, client ID e secret, canal
  customizado registrado de novo para o app novo, reinstalação no piloto e
  workflows republicados. Observação: com lista de portais (sem `*`), a URL de
  instalação pede só os escopos do piloto, sem `crm.schemas.*.write` e
  `automation`; o provisionamento completo só é exercitado com `*`.
- **App novo na conta de desenvolvedor, 2026-12-05.** O CLI `hs` ganhou a conta
  `zapspot-dev` (`52159124`); o padrão global continua `espanha-facil` e o
  arquivo `.hsaccount` (fora do git) fixa `52159124` só neste repositório.
  `hs project upload --account 52159124` criou o projeto `zapspot` e o app
  **`65318019`** (client ID `a998b1ed-bacb-4652-86fe-7815527d89d7`), build #2
  implantado com card, card de Lead e as duas ações de workflow. O build #1
  falhou: app novo não aceita o escopo legado `automation`. Pela doc de
  escopos granulares, ele vira `workflows.all.read/write/delete/publish/trigger`;
  esses cinco entraram nos escopos condicionais do manifesto, da instalação
  aberta e do `oauth-login.ts --workflow-actions`. **A confirmar:** a doc de
  ações de workflow 2026-03 ainda cita `automation` para
  `/automation/actions/callbacks/.../complete`; conferir o envio de modelo por
  workflow no app novo. Contas de teste do desenvolvedor (`52159134` e
  `52417637`) instalam sem allowlist. Local: 188 testes, typecheck e `hs project
  validate`. A chave de desenvolvedor do `.env` é do portal `52159134` e a API
  recusa usá-la com o app novo.
- **Piloto trocado para o app `65318019`, 2026-12-05; regressão aprovada.**
  Canal customizado do app novo registrado com a chave de desenvolvedor da
  `52159124` e `webhookUrl` da VPS: canal **`4089079`** (o `3718607` era do app
  antigo). Postgres, numa transação: tenant do `52159134` apontado para o app
  `65318019`, escopos do token zerados para a reinstalação passar pela trava
  de perda de escopo, e `custom_channels` trocado para `4089079`. Dokploy com
  `HUBSPOT_APP_ID`, `HUBSPOT_CLIENT_ID` e `HUBSPOT_CLIENT_SECRET` novos e
  `HUBSPOT_SITE_ALLOWED_PORTALS=*` (seguro enquanto a distribuição é
  `private`); deploy da imagem do server
  `sha256:ca069f52ffd0a04dbce155aee70d8a7e79993b2bd1dd4806734874b705ab0b97`
  (web inalterada). Reinstalado no `52159134` pelo site com os escopos
  `workflows.all.*`. A conta de canal foi religada ao Inbox Comercial
  (`948001000`) pelo `HubSpotChannelAdmin`, dentro do worker: `4246569733` →
  **`4690257684`**. Cards do app novo nos layouts de Contato, prévia de Leads e
  registro de Negócio (o antigo saiu dos três); no Chrome, os cards de Lead e
  Negócio mostraram o histórico do contato. Workflows `1938653853` (texto,
  ação `1-281111148`, mesmo texto e tokens) e `1943373179` (modelo, ação
  `1-281111581`, mesmo template) usam as ações do app novo; o seletor de
  modelos carregou pelo app novo. `.env` local: `HUBSPOT_DEV_ACCOUNT_API_KEY`
  e `HUBSPOT_NEW_CLIENT_SECRET` (nomes só; valores fora do git).
  **Regressão ponta a ponta (piloto, número real do Boni):** entrada de texto
  chegou ao Inbox Comercial pelo canal `4089079`, numa conversa nova (a troca
  de canal abre outra conversa, sem proprietário, visível em "Tudo aberto"; a
  antiga fica com o histórico); envio pelo card, resposta pelo Inbox e as duas
  ações de workflow (texto e modelo) aceitas pela Meta e recebidas no
  celular. Os dois jobs `workflow-template-send` concluíram, e o worker só
  conclui depois de a HubSpot aceitar o callback `/complete`: **os escopos
  `workflows.all.*` bastam para o callback**, sem o legado `automation`.
  Nenhum job falhou. Depois disso, o app antigo `56758508` foi desinstalado do
  `52159134`; só o `65318019` segue instalado.
- **Tarefa 15 no portal `52417637`, 2026-12-05: parcial, bloqueada na Meta.**
  Instalação aberta pelo site funcionou (escolha do portal na tela da HubSpot,
  aceite do app não verificado, escopos opcionais de Files concedidos); sem
  passar por `/conta`. Provisionamento concluiu em menos de 20 s: 9
  propriedades `zapspot_*` em contatos, empresas e negócios (o código cobre só
  esses três; Leads fica sem propriedades) e pasta pronta segundo o checklist.
  **Embedded Signup bloqueado:** a janela da Meta mostra "Inob não pode integrar
  clientes no momento". O portfólio `630652490851373` (dono do app Meta
  `1585311196219909`) não iniciou a verificação da empresa nem a integração
  como Provedor de Tecnologia; as permissões `whatsapp_business_*` estão só
  "Pronto para teste". Pela doc da Meta, integrar clientes exige ser Tech
  Provider com acesso avançado (App Review) e empresa verificada. Isso é decisão
  e documentação do Boni (CNPJ, termos, vídeos do App Review). Achado à parte:
  "Continuar como…" numa autorização anterior devolvia só o `code`, sem o
  evento `FINISH`, e a página esperava 15 min; o commit `a953377` encerra a
  espera em 10 s e orienta "Editar configurações"; implantado na VPS com a
  imagem do server
  `sha256:ce5d9c2ab9da75e5bcfc80fb7a4206901c8e9d56789cde4a4891443e2c21a559`
  (web inalterada); API e worker saudáveis, `/ready` 200 e o script novo servido.
  Sem depender da Meta, também passaram no portal novo: card do app no layout
  de Contato (carrega e aplica a autorização por contato; com contato sem
  proprietário mostra "Histórico indisponível", como previsto); as duas ações
  (`1-281111148` texto e `1-281111581` modelo) aparecem no editor de um workflow
  de contatos (workflow de teste `1943445109`, desligado); desinstalação →
  token expirado à força no worker → refresh recusado → tenant `suspended`;
  reinstalação pelo site → o mesmo tenant volta a `active` e o refresh funciona.
  **Falta na Tarefa 15:** WhatsApp, Inbox, troca de mensagens no portal novo e
  regressão do piloto depois disso; dependem da Meta liberar o Embedded Signup.
  Roteiro para destravar (verificação da empresa, Tech Provider, configurações
  básicas pendentes, vídeos e descrições das duas permissões):
  [meta-app-review.md](meta-app-review.md). No app Meta faltam as URLs de
  privacidade, termos, exclusão de dados e site. Rascunhos de `/privacidade`
  (com a seção `#exclusao-de-dados`) e `/termos` escritos em 2026-12-05
  (`web/app/(legal)/`, links no rodapé, build local ok). Campos preenchidos
  com o Boni como pessoa física (sem CNPJ por enquanto), exclusão em 30 dias,
  sem reembolso de período pago, responsabilidade limitada a 12 meses.
  Publicados na VPS em 2026-12-05 com a imagem web
  `sha256:87357a841c94aaa17ae80c078e8c58a8cc24cf1eaa5aa50734dc57c408fad568`
  (server inalterado): `/privacidade`, `/termos` e `/` respondem 200, a âncora
  `#exclusao-de-dados` e os links do rodapé estão no ar, `/ready` 200. As quatro URLs
  (privacidade, termos, exclusão de dados e site) foram salvas no app Meta e
  conferidas na página. Ícone e categoria (Negócio e Páginas) também salvos; próximo bloqueio é a
  verificação da empresa, que deve exigir CNPJ.
  **Alternativa sem verificação (avaliada em 2026-12-05, não adotada por ora):**
  número comprado pela Inob na WABA da própria Inob (doc da Meta: até 2 números
  e 250 contatos/24 h fora da janela sem verificação; o número precisa ser da
  Inob). O código já suporta: instalação, Inbox nos dois sentidos e card por
  `phone_number_id`; a ligação seria um insert manual em
  `meta_waba_connections` reaproveitando o token criptografado do piloto, mais
  o portal em `HUBSPOT_SITE_ALLOWED_PORTALS`. Ficam presos ao portal do
  piloto: ação de workflow de template (`HUBSPOT_WORKFLOW_TEMPLATE_PILOT_PORTAL`)
  e o espelho no Inbox das mensagens enviadas pelo card. O Boni decidiu não
  mudar isso agora. **Correção (pesquisa de 2026-12-05):** a Meta descontinuou
  o modelo On-Behalf-Of (último onboarding em 2025-09-29) e os termos proíbem
  revender a plataforma; hospedar número de cliente na WABA da Inob não deve
  ser usado. Pessoa física não passa na verificação; caminho recomendado:
  abrir SLU/EI no Simples (MEI não cobre software). Detalhes no relatório
  local `reports/Verificação Meta sem CNPJ.md` (não versionado). Não existe rotina de exclusão
  automática; a política promete exclusão manual por pedido. A verificação da
  empresa na Meta deve exigir CNPJ: segue como bloqueio do App Review.

[Plano de implementação](superpowers/plans/2026-12-05-public-onboarding.md) ·
[Arquitetura do OAuth](architecture.md#oauth) ·
[Roteiro manual](../server/scripts/smoke/README.md#onboarding-público-em-portal-de-teste)

### Hospedagem na Vercel

O [piloto ZapSpot](https://zapspot-pilot.vercel.app) está publicado em projeto
Vercel dedicado. A página de produto foi migrada para Next.js App Router. As
rotas transacionais, OAuth e webhooks continuam no Fastify e compartilham a
mesma origem pelo Vercel Services. O container da API inclui `ffmpeg`.
O Vercel Daemon roda o pg-boss com 1 GiB e usa o mesmo Postgres Neon isolado,
no qual as migrations foram aplicadas. O deploy do piloto usou a Vercel CLI,
pois o diretório local está sem repositório Git.

**Verificado no Chrome:** página de produto, preço, prévia interativa de workflow,
checkout simulado e a tela final do onboarding. **Verificado na Vercel:** API
saudável, webhooks sintéticos assinados de Meta e HubSpot, rejeição de assinatura
ausente/inválida, deduplicação e processamento de texto nos dois sentidos com
adapters fake. Com o Daemon parado, a API gravou um evento como pendente e uma
nova instância consumiu o mesmo evento após voltar.

**Verificado localmente:** build do Next.js, build e typecheck do backend, 149
testes com Postgres. A seleção web divide o arquivo em partes autenticadas de
512 KiB e a rota privada envia bytes por streaming. Isso atende ao limite padrão
da Vercel por requisição. Ainda falta validar no piloto conectado a CRM a
reprodução e o envio de mídia no limite de 16 MB. A auditoria das dependências
de execução do site e do servidor terminou com zero avisos. A limpeza dos
testes de webhooks passou a excluir apenas seus próprios registros para evitar
interferência nos testes de recibos executados em paralelo.

O ambiente Production da Vercel é dedicado ao piloto, pois Daemons está em beta
e roda apenas nesse tipo de deployment. A validação inicial usou conectores
fake. Desde o corte de 2026-12-04, o deploy integrado usa o portal e o número
de teste com banco isolado. A cobrança do site permanece em demonstração.
O polling contínuo pode consumir a cota de banco, portanto dimensionar o plano
antes de prometer operação 24/7. O próximo passo de integração é conectar o
portal HubSpot e a WABA de teste ao domínio estável e validar mídia, sincronização
e assinatura Stripe aprovada/recusada no mesmo ambiente.

Fontes: [Vercel Services](https://vercel.com/docs/services),
[Daemons](https://vercel.com/docs/daemons),
[limite de payload](https://vercel.com/docs/errors/function_payload_too_large)
e [cotas do Neon Free](https://neon.com/blog/neon-free-plan-1-gb-per-project).

### Assinaturas e operação comercial

Em 2026-11-30, o site passou a apresentar o plano único de R$ 199,00 por mês.
O código oferece Checkout e Portal do Cliente do Stripe em sandbox. Cada assinatura
é vinculada a um portal HubSpot autorizado. A página Minha conta mostra situação
da assinatura, vencimento do período pago e etapas de ativação. O painel restrito
lista assinaturas por portal e exibe acessos pagos, atrasos, ativações pendentes,
MRR de assinaturas em dia, faturado e recebido bruto no mês.

O retorno do checkout não concede acesso. O webhook autenticado e idempotente
reconcilia assinatura e faturas com o Stripe. O vencimento do período pago é
conferido no card, no processamento do Inbox e nos workflows quando o modo de
cobrança está ligado. Cancelar a renovação mantém acesso até o vencimento.
Atraso mantém acesso até o fim do período já pago. Uma renovação paga reativa
o produto. O histórico que já chegou ao CRM permanece na HubSpot.

**Validação local e sandbox.** Com OAuth simulado e o Stripe Sandbox, o
Chrome concluiu uma assinatura de R$ 199,00 com cartão fictício. O ZapSpot
validou a assinatura do webhook e liberou o acesso após reconciliar a fatura. A área
de cobrança mostrou a fatura e permitiu cancelar a renovação no fim do período.
Foi confirmado que o ZapSpot reconhece o cancelamento agendado e mantém o
acesso pago. A validação corrigiu o cabeçalho de navegação dos formulários,
o parâmetro de métodos de pagamento da API Stripe Endive e a interpretação
da data de cancelamento. A suíte local também cobre checkout concorrente,
webhooks duplicados, renovação e vencimento com adapters de teste.

A instalação self-hosted retirou as rotas e os controles de assinatura.
Os resultados históricos acima referem-se ao sandbox anterior.

## Sincronização da Caixa de Entrada

- **Help Desk.** A HubSpot documenta canais personalizados no Help Desk, mas a conexão
  e os testes do ZapSpot foram feitos no Inbox Comercial. Os cards estão configurados
  para registros do CRM e prévia de Leads. Antes de anunciar suporte ao Help Desk,
  verificar a elegibilidade do app privado no portal de teste e validar criação e associação
  do ticket, resposta pelo Help Desk e sincronização com o card no mesmo thread.
  [Canais personalizados no Help Desk](https://knowledge.hubspot.com/help-desk/connect-custom-channels-to-help-desk).
- **Corrigido e ativo para texto no contato piloto em 2026-11-29.** A entrada no canal
  publica o número canônico do contato e o número registrado no canal como participantes.
  A saída espelhada usa o mesmo par em sentido inverso. O backend corrigido está no túnel
  temporário do piloto. O card usa o build nº 46 implantado na conta de teste.
- **Ponta a ponta no piloto.** Uma entrada real do WhatsApp, um texto enviado pelo card e
  uma resposta enviada pelo Inbox ficaram no mesmo thread aberto e associado ao contato.
  A API da HubSpot confirmou os IDs de thread e uma cópia de cada saída. A Meta registrou
  uma confirmação assinada de entrega para cada envio. O CRM registrou os dois textos,
  o horário da última saída e voltou a **Aguardando equipe** após a nova entrada.
- **Reabertura automática validada no piloto em 2026-11-29 e 2026-11-30.** O escopo
  `conversations.write` foi aprovado e o token do piloto foi atualizado. A conversa foi
  fechada antes de cada teste. Uma resposta manual pelo card reabriu o mesmo ID, teve um
  espelho no Inbox e uma entrega confirmada pela Meta. Uma nova entrada real pelo WhatsApp
  também reabriu o mesmo ID e foi publicada uma vez. Em ambos os casos, a Conversations API
  confirmou o ID e o backend registrou o PATCH de reabertura aceito. Build, typecheck e 26
  testes direcionados já haviam passado. Em 2026-11-30 o túnel temporário foi renovado,
  ambos os callbacks foram confirmados por leitura e o build nº 49 foi implantado na conta
  de teste com a nova origem do card.
- **Histórico legado.** Entradas publicadas sem destinatário continuam no thread anterior.
  A correção vale para novas mensagens no piloto e não migra histórico.
- **Validação local.** Build, typecheck dos scripts e os 15 testes direcionados passaram,
  incluindo a seleção do número registrado na rota, o payload de entrada, o reconhecimento
  de números brasileiros e a deduplicação do espelhamento. A suíte completa tem testes
  intermitentes de concorrência em mídia e projeção de recibo, fora da mudança de roteamento.
- **Próximo passo.** Validar com outro contato de teste sem thread anterior antes de ampliar
  o espelhamento. Migrar o piloto para uma origem HTTPS estável. O espelhamento de mídia,
  templates aprovados e a replicação das propriedades aos objetos associados seguem pendentes.
  Ver [arquitetura](architecture.md#espelhamento-de-saídas-na-caixa-de-entrada) e
  [roteiro](../server/scripts/smoke/README.md#espelhamento-de-texto-na-caixa-de-entrada).

## Avaliação de produto — 2026-11-30

**WhatsApp nativo como alternativa, 2026-12-05.** A documentação da Conversations
API `2026-09` exclui explicitamente o envio pelo WhatsApp conectado à HubSpot.
O cliente pode conectar o próprio número pelo fluxo da HubSpot, sem depender do
App Review do app Meta do ZapSpot. O número continua sujeito aos requisitos da
Meta. Atendimento humano, mídia e workflows de templates podem rodar na HubSpot.
O envio a partir do card e do Inbox web, assim como o workflow de texto livre,
continuam dependendo de uma API de mensageria externa ao canal nativo. O card
pode ser avaliado para leitura com `conversations.read` e `conversation.newMessage`.
A disponibilidade efetiva de anexos, autoria e recibos por mensagem nativa segue
sem teste. No Help Desk, o guia de roteamento direto ao proprietário exige
cookie. Um workflow de atribuição é outra opção documentada, sujeito à
associação do contato, permissões de ticket e aceite com usuários distintos.

**Alternativa para manter o envio pelo ZapSpot.** A 360dialog documenta até
três números para parceiros ainda sem registro de Tech Provider, enquanto o guia
de entrada do programa lista esse registro como pré-requisito. A elegibilidade
deste piloto depende de confirmação da 360dialog. A Twilio exige o programa
para ISVs que integram clientes. A Meta mantém verificação da empresa e App
Review no fluxo do próprio app, inclusive com Solution Partner.

**Recorte comercial e próximo teste.** Para vendas e prospecção, comparar o Inbox
de Conversas e os registros de Contato e Negócio com o Inbox web do ZapSpot.
A HubSpot permite restringir a caixa a usuários ou equipes e atribuir conversas.
O isolamento por proprietário do contato ainda precisa de teste. As sequências
nativas oferecem tarefa manual e o envio automático de templates acontece em
workflows. O primeiro contato iniciado pela empresa exige consentimento e
template aprovado pela Meta. No segundo portal, com número separado, dois
vendedores e um gestor, testar primeiro contato, retorno após 24 h, troca de
responsável, acesso direto ao histórico e acompanhamento no negócio. Confirmar
elegibilidade na 360dialog antes de implementar um adapter. Evidência documental
e revisão de código, sem testes locais, chamadas autenticadas ou ponta a ponta.
[Inbox de Conversas](https://knowledge.hubspot.com/inbox/set-up-the-conversations-inbox#create-a-new-inbox) ·
[Sequências](https://knowledge.hubspot.com/sequences/create-and-edit-sequences) ·
[Política do WhatsApp](https://whatsappbusiness.com/policy/) ·
[Conversations API](https://developers.hubspot.com/docs/api-reference/latest/conversations/conversations/guide#send-messages-to-threads) ·
[Templates](https://knowledge.hubspot.com/templates/use-whatsapp-message-templates-in-hubspot) ·
[Roteamento](https://knowledge.hubspot.com/help-desk/route-tickets-in-help-desk#setup-automatic-ticket-assignment-for-whatsapp-channels) ·
[Meta Tech Provider](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers) ·
[Limite da 360dialog](https://docs.360dialog.com/partner/get-started/tech-provider-program) ·
[Pré-requisitos da 360dialog](https://docs.360dialog.com/partner/get-started/quickstarts/get-started-as-a-partner) ·
[Twilio ISV](https://www.twilio.com/docs/whatsapp/isv/tech-provider-program/integration-guide).

**Propriedades do WhatsApp sem ZapSpot, 2026-12-05.** O Inbox nativo tem campos
por conversa para primeira e última entrada, primeira resposta humana, última
resposta e direção da última mensagem. Workflows de Conversas podem atualizar
propriedades do Contato associado. No Contato, a janela pode ser calculada pela
última entrada mais 24 horas. O tempo de primeira resposta documentado pela
HubSpot segue a lógica de atribuição, enquanto o ZapSpot mede da primeira
entrada à primeira resposta humana. A direção nativa considera comentários e
o ZapSpot ignora automações no estado de espera. Não foi encontrado recurso
sem código para consolidar as dez últimas mensagens em um campo. O histórico
continua disponível na timeline do Contato quando há associação.

**Próxima prova das propriedades.** Checagem documental, sem chamadas
autenticadas. No portal de teste, filtrar a conversa nativa por WhatsApp e
testar o espelhamento das datas para o Contato com duas entradas seguidas,
resposta do vendedor, comentário interno e novo thread. Confirmar reinscrição,
precisão de hora e atribuição ao Contato antes de copiar para o Negócio.
O gatilho de Contato de resposta WhatsApp só cobre resposta explícita ao
template ou botão de resposta rápida.
[Campos de Conversas](https://knowledge.hubspot.com/inbox/hubspots-conversations-properties) ·
[Ações de workflow](https://knowledge.hubspot.com/workflows/choose-your-workflow-actions#crm-actions) ·
[Gatilhos](https://knowledge.hubspot.com/workflows/set-event-enrollment-triggers) ·
[Cálculos](https://knowledge.hubspot.com/properties/create-calculation-properties).

Em 2026-12-04, Boni confirmou o Inbox web do ZapSpot como tela principal dos vendedores.
O MVP usa o proprietário do contato na HubSpot para a carteira. O Inbox da HubSpot pode
acompanhar o histórico. A operação simultânea de respostas ainda não foi testada nesse MVP.

Inbox da HubSpot e card do registro cobrem as duas rotinas do piloto. O vendedor trabalha
no CRM e a equipe pode usar a caixa de entrada para triagem. Ainda não há evidência para
prometer acesso estrito por carteira nas duas superfícies. O card autoriza histórico e envio
por proprietário do contato ou gestor configurado. O worker de saída do Inbox aplica a
janela da Meta, mas não revalida o proprietário que respondeu. A atribuição automática e a
transferência de carteira ainda precisam ser demonstradas com usuários distintos.

O WhatsApp nativo já cobre caixa compartilhada, abertura de conversa a partir do CRM,
templates com variáveis, workflows e coexistência com o app móvel em números elegíveis.
Em 2026-12-04, a documentação do Inbox nativo confirmou o envio manual de notas de voz
no beta WhatsApp Voice Notes, com adesão por Super Admin e janela de 24 horas do WhatsApp.
No portal de teste, a página Canais mostrou uma instância do canal personalizado ZapSpot
e o WhatsApp nativo ainda por conectar. A gravação nativa não foi testada. Para comparar
os editores, o próximo passo é usar um número de teste com o canal nativo e o beta ativos.
O guia do Inbox documenta 1.000 mensagens de template por mês como franquia do canal
nativo. A leitura do código confirmou o envio do ZapSpot direto à Cloud API da Meta,
inclusive para respostas pelo Inbox. O efeito no contador foi inferido pelo caminho de
envio, sem teste de consumo no portal.
Desde 2026-10-01, a Meta oferece outra franquia, de 1.000 mensagens de atendimento
entregues por número ao mês. O excedente pode ser cobrado e depende de um meio de
pagamento cadastrado na Meta. Conferir essa condição no WhatsApp Manager antes do piloto.
Na tabela em BRL vigente em 2026-12-04, para destinatários +55, o excedente de atendimento
e os templates de utilidade ou autenticação custam R$ 0,0350 por entrega na tarifa-base.
Templates de marketing custam R$ 0,3217. Esta checagem foi documental.
[Preços da Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/#free-tier-of-monthly-service-messages).
Para clientes externos, a Meta documenta faturamento direto ao cliente no modelo Tech
Provider, com conta e meio de pagamento do cliente. Esse fluxo ainda precisa ser validado
no onboarding. [Modelos de parceiros da Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/overview#tech-providers).
O Help Desk documenta roteamento por proprietário do contato, com a condição de
identificação indicada no guia. Treble já oferece resposta no Inbox, histórico e propriedades
no CRM, segmentação, automações e métricas. A vantagem a demonstrar é a operação com um
número compartilhado, uma carteira por vendedor e a conversa disponível no contexto do
registro, com métricas de atendimento acionáveis pelo CRM. Essa combinação está parcialmente
validada no piloto, com texto reaberto no mesmo thread e propriedades em um contato.

**Próximo aceite de produto.** Dois vendedores, um gestor, dois contatos atribuídos e um sem
proprietário, todos no mesmo número de teste. Conferir acesso, visualização por URL direta,
resposta, transferência, triagem e espelhamento em ambas as superfícies. Comparar primeiro com
as permissões e o roteamento nativos. Se o Inbox compartilhado não atender ao acesso por
carteira, avaliar Help Desk para supervisão ou uma página do ZapSpot por carteira dentro da
HubSpot. Em seguida, validar mídia e falhas visíveis no Inbox, template com consentimento e
propriedades para todos os contatos do piloto. HTTPS estável, monitoramento e onboarding
de WABA são condições operacionais antes de clientes externos. A pesquisa consultou o código,
os testes anteriormente registrados e fontes públicas, sem novas chamadas ao piloto.

Fontes: [Inbox nativo](https://knowledge.hubspot.com/inbox/connect-whatsapp-to-the-conversations-inbox),
[roteamento do Help Desk](https://knowledge.hubspot.com/help-desk/route-tickets-in-help-desk#setup-automatic-ticket-assignment-for-whatsapp-channels),
[templates nativos](https://knowledge.hubspot.com/templates/use-whatsapp-message-templates-in-hubspot),
[Treble no Marketplace](https://ecosystem.hubspot.com/marketplace/listing/treble-whatsapp).

## Próximos testes no CRM

1. Testar o card de histórico no portal de teste com dois vendedores e um gestor.
   Build nº 3 implantado no portal `52159134`, com o card adicionado à Visão geral do
   layout padrão de Contatos. O app foi reautorizado com `crm.objects.owners.read` e os
   tokens foram gravados criptografados no Postgres. A rota está ativa no túnel temporário
   do piloto. O contato usado no teste de WhatsApp foi atribuído ao Boni. Pela rota
   pública, a consulta assinada de teste retornou as três mensagens para o owner, bloqueou
   usuário fora da carteira (HTTP 403) e rejeitou outro portal (HTTP 404). O contato correto
   e a mensagem original foram confirmados sem imprimir o histórico. A renderização no CRM
   ainda precisa de verificação visual. O portal tinha um único owner ativo, então falta
   testar a transferência entre dois usuários reais. Para a triagem, configurar
   `HUBSPOT_CONTACT_CARD_MANAGERS` com usuários autorizados por portal.
   Ver a [especificação de carteira](superpowers/specs/2026-11-28-contact-whatsapp-card-design.md).
2. O mini-inbox está implementado localmente. Atualiza a página mais recente a cada 15
   segundos após a consulta, mostra os recibos assinados da Meta e envia texto diretamente
   pela Cloud API. A saída do card fica no histórico do ZapSpot. O envio revalida owner e
   janela, e reserva uma única tentativa por chave no Postgres. Build, typecheck do card
   e 118 testes passaram com Postgres de teste e adapters simulados. Build nº 4 publicado
   no portal 52159134 com um novo túnel temporário. Servidor e proxy foram reiniciados,
   GET e POST sem assinatura retornaram 401 e os callbacks da HubSpot e da WABA de teste
   foram atualizados e confirmados por leitura da API. Em 2026-11-28, a inspeção do build
   nº 5 no CRM mostrou balões quase da largura do card e rolagem da página até o compositor.
   O build nº 6 foi implantado e conferido no mesmo portal. O histórico apareceu com
   entradas à esquerda, saídas à direita e o botão ao lado do campo. O botão habilitou
   com um rascunho e voltou a desabilitar ao limpar. O typecheck e a validação do projeto
   passaram. O layout nativo segue com balões brancos e o compositor rola junto com o
   card. Para reproduzir o conceito, avaliar uma superfície com frontend próprio,
   preservando a autorização por tenant e responsável. A entrega de uma nova resposta
   real pelo build nº 6 ainda precisa de teste.
   O build nº 7 foi implantado em 2026-11-28. O CRM confirmou nome e sobrenome do
   contato no cabeçalho e acima da recebida, e o nome do autor original acima das
   duas respostas do Inbox já existentes. O card identifica o usuário autenticado
   pela chave de envio, e o Inbox pelo ator gravado no webhook do mesmo tenant.
   Quando a autoria não pode ser resolvida, o card mostra “Autor indisponível”.
   Passaram 100 testes locais e o build. Os 19 testes de Postgres ficaram fora desta
   execução. Ainda falta validar o nome numa nova resposta enviada pelo próprio card.
   O build nº 10, implantado em 2026-11-28, foi conferido no CRM com o nome do
   contato dentro da etiqueta azul e o do autor da resposta dentro da verde. Os
   balões ganharam largura para acomodar os sobrenomes na tela de teste.
   O typecheck do card passou. O componente Tile não tem cor de fundo configurável.
   O build nº 12 deixou o indicador da janela centralizado abaixo do campo de resposta,
   após uma linha divisória. O cabeçalho interno simplificado do build nº 11 foi
   mantido. Typecheck, deploy e conferência no portal de teste passaram.
   O build nº 13 testou o iframe experimental sem dados do CRM. A moldura apareceu
   no registro, mas o CRM exibiu a página de teste como bloqueada. O build nº 14
   retirou a prévia e a URL permitida. O build nº 15 mostra as quatro mensagens mais
   recentes por padrão e expande o histórico completo no mesmo card. Os balões usam
   uma linha para nome, horário e recibo, seguida do texto. Typecheck e deploy
   passaram. Conferência no Chrome mostrou quatro mensagens na abertura, sete
   na expansão e quatro após recolher. A rolagem continua sendo a da página.
   O build nº 18 restaurou as bordas dos balões com o Tile compacto da HubSpot,
   após o teste do Box sem borda no build nº 17. O espaçamento interno entre a linha
   de autoria e o texto segue reduzido. Typecheck, deploy e conferência visual passaram.
   O build nº 19 removeu o rótulo visível do campo de resposta. A dica “Escreva uma
   mensagem…” continuou aparecendo no campo e como nome do campo no Chrome.
   Typecheck, deploy e conferência no portal de teste passaram.
3. Se for repetir o teste, revalidar o túnel temporário e os callbacks da Meta e da HubSpot,
   configurados para ele. O caso verificado é uma conversa de texto iniciada pelo usuário.
4. Validar o bloqueio de texto livre pelo inbox e a entrega do template aprovado
   `hello_world` (`en_US`) pela API da Meta depois de 2026-11-29 às 08:14:19 (Brasília),
   se o destinatário de teste não mandar outra mensagem antes. A proteção no worker já
   passou no teste unitário. O envio por template ainda não existe no inbox do ZapSpot.
   Conferir `delivered` ou `failed` no webhook da Meta, pois um HTTP 200 sozinho não
   comprova entrega.

O Fastify tem rotas de instalação e callback para o piloto do site. O
modo real da Meta usa um token no boot. Mídia, status, templates e ações de
workflow continuam para depois do teste de texto.

Detalhes em [arquitetura](architecture.md) e no [roteiro de smoke tests](../server/scripts/smoke/README.md).
Regras de atualização em [AGENTS.md](../AGENTS.md).
