# ZapSpot — estado atual

Última atualização: 2026-12-09.

## Distribuição atual

A `main` contém a integração self-hosted WhatsApp Cloud API → Inbox nativo da
HubSpot, card CRM e workflows. Não inclui site, onboarding web, Inbox externo,
Next.js, Dockerfiles, Compose ou pipeline de imagens. A variante completa com
Inbox web segue preservada em `dev-inbox-web`, sem alterações nesta tarefa.

Instalação e diagnóstico estão em [guia-agents.md](../guia-agents.md).
[AGENTS.md](../AGENTS.md) e [CLAUDE.md](../CLAUDE.md) encaminham para esse guia.
A licença é MIT. O GitHub reportou o repositório como público em 2026-12-09;
a visibilidade não foi alterada por esta verificação.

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

## Publicação para testes

A [verificação para abertura pública](public-release-check.md) foi concluída
em 2026-12-09. As buscas pelo histórico e branches não identificaram segredos
reais; os dois alertas do Gitleaks são do exemplo público da HubSpot. Existem
metadados do piloto e contato de suporte antigos no histórico; não houve
reescrita do Git. As versões antigas continuam nas branches preservadas.

Os 11 alertas de dependências foram resolvidos com `tsx` 4.23.15,
`node-pg-migrate` 9.0.1 e Vitest 4.1.12. `npm audit` completo, de produção e do
card retornou zero alertas. Nenhuma versão de dependência de produção mudou.
A CI agora executa auditoria, e o requisito declarado é Node.js 22.13+.

Uma cópia limpa passou em instalação de dependências, 11 migrações em banco
vazio, repetição sem pendências, CLI local, build, typechecks e 206 testes em
Node 22.13.0, 22.23.5 e 25.2.1. O migrador atualizado também reconheceu sem reaplicar
um banco descartável migrado pela v7. O card passou no typecheck. Runtime
fake/fake com API/worker retornou 200 nos três probes. Isso não é aceite integrado.

A main pode ser divulgada como versão experimental para testes; o README
explicita os pré-requisitos e a pendência de aceite real do novo setup. Isso
não representa prontidão para produção, aprovação Meta ou publicação no Marketplace.

## Pendências e próximo passo

Executar o aceite do novo setup em ambiente HTTPS de teste: autorizar o app,
confirmar o canal, conectar a WABA e o Inbox, conferir provisionamento e
validar uma mensagem e resposta até a entrega. Conferir card, mídia e
workflows quando habilitados. Confirmar tier HubSpot e esquema de assinatura
do callback do canal antes de piloto externo. O plano local de aceite ainda
depende de ativos separados ou corte temporário e de destinatário autorizado.
