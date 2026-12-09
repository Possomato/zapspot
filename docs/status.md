# ZapSpot — estado atual

Última atualização: 2026-12-09.

## Distribuição atual

A `main` contém a integração self-hosted WhatsApp Cloud API → Inbox nativo da
HubSpot, card CRM e workflows. Não inclui site, onboarding web, Inbox externo,
Next.js, Dockerfiles, Compose ou pipeline de imagens. A variante completa com
Inbox web segue preservada em `dev-inbox-web`, sem alterações nesta tarefa.

Instalação e diagnóstico estão em [guia-agents.md](../guia-agents.md).
[AGENTS.md](../AGENTS.md) e [CLAUDE.md](../CLAUDE.md) encaminham para esse guia.
A licença é MIT. A visibilidade do repositório não foi alterada.

## O que mudou

- API e worker executam juntos por padrão, com Node.js e Postgres. O operador
  escolhe hospedagem e pode separar os processos pelos argumentos existentes.
- A CLI `npm run setup -- ...` oferece checagem, OAuth, WhatsApp, importação do
  canal, seleção/conexão ao Inbox, status e nova tentativa de provisionamento.
- OAuth usa receptor temporário com state aleatório: localhost em teste ou
  HTTPS encaminhado à porta loopback de setup. Tokens e PIN são criptografados.
- Registro do canal é uma ação administrativa única descrita no guia oficial;
  o comando `channel` importa seu ID e não cria canais remotos implicitamente.
- `HUBSPOT_PORTAL_ID` substitui `HUBSPOT_SITE_ALLOWED_PORTALS`. Instâncias
  existentes precisam copiar o valor para manter o espelhamento do card/workflows.
- Migrações históricas, incluindo tabelas antigas sem runtime ativo, foram
  preservadas para compatibilidade. A CI agora verifica Node, sem imagens.

## Verificações locais

- 206 testes passaram com adapters simulados e Postgres descartável isolado.
- Typecheck do runtime, typecheck dos scripts e build passaram.
- Todas as migrações aplicadas em banco vazio; wrapper de migração validado.
- CLI `check`, `status` e `help` executados com configuração sintética.
  Setup externo sem `--apply` foi rejeitado.
- Boot compilado com API e worker juntos: `/health`, `/ready` e `/health/sync`
  retornaram 200. `/`, `/onboarding`, `/oauth/callback`, `/site/styles.css`
  e `/inbox` retornaram 404 no runtime.

## Chamadas isoladas e ponta a ponta

Nenhuma chamada real à Meta ou HubSpot nesta mudança. O fluxo novo por CLI
precisa de aceite em portal e número de teste. Evidências do piloto anterior
estão no histórico Git e nos roteiros; não comprovam este novo processo de
instalação. A CI remota verifica Node; testes com Postgres foram executados localmente.

## Pendências e próximo passo

Instalar seguindo o guia em ambiente HTTPS de teste: autorizar o app,
confirmar o canal, conectar a WABA e o Inbox, conferir provisionamento e
validar uma mensagem e resposta até a entrega. Conferir card, mídia e
workflows quando habilitados. Confirmar tier HubSpot e esquema de assinatura
do callback do canal antes de piloto externo.

Antes de tornar o repositório público, revisar conteúdo e histórico por
segredos/dados do piloto e confirmar os requisitos das plataformas. Esta
limpeza não equivale a aprovação Meta, publicação no Marketplace ou auditoria
do histórico para abertura pública.
