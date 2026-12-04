# Roteiro do corte: Vercel → VPS (Dokploy)

Preparado em 2026-12-04. Escopo: app HubSpot `56758508`, portal de teste `52159134`,
canal `3718607`, número e WABA de teste da Meta. Origem nova: `https://zapspot.pingodeluz.com`.
Origem antiga: `https://zapspot-pilot.vercel.app`. Nada aqui toca produção.

[Plano de migração](2026-12-04-full-vps-migration.md) · [Estado atual](../../status.md)

## O que já está pronto

- **Imagens:** `ghcr.io/possomato/zapspot-server` e `zapspot-web`, fixadas por digest no
  Compose "ZapSpot Release" do Dokploy. A VPS baixa as imagens com o registry `GHCR Possomato`.
- **VPS em homologação:** API em modo `real` só para o Inbox web, worker forçado a `fake` no
  Compose, base `zapspot_integrado_ensaio` (cópia de ensaio). Saúde, prontidão e sync em 200.
- **Banco:** papel `zapspot_app` sem superusuário, dono dos objetos da base de ensaio. A
  montagem `/zapspot-transfer` do Postgres aponta para `/home/dev/zapspot-transfer` na VPS,
  acessível pelo SSH `dev`.
- **App HubSpot:** branch `cutover/vps-origin` troca a origem no card, OAuth, URLs permitidas
  e nas duas ações de workflow. `verify-hubspot-origin.ts` e `hs project validate --account
  52159134` passaram. Ainda não foi enviado à HubSpot.
- **Callbacks:** `server/scripts/smoke/cutover-callbacks.ts` lê (padrão) ou troca
  (`--apply`) o `webhookUrl` do canal HubSpot e os overrides do número e da WABA da Meta.
  A leitura de 2026-12-04 confirmou tudo na Vercel; o callback padrão do app Meta está num
  túnel antigo, sem efeito porque número e WABA têm precedência. A VPS já responde ao
  desafio de verificação da Meta.
- **Variáveis do corte:** `.env.dokploy-corte` (local, fora do git) com os mesmos valores
  configurados na Vercel, modos `real` e `DATABASE_URL` para a base final `zapspot_piloto`.
  Falta só a senha do `zapspot_app`. A `ENCRYPTION_KEY` é a mesma da Vercel.

## Janela

Duração prevista: 30 a 45 minutos. Ninguém envia mensagens, usa o card, roda workflows ou
mexe no Inbox Comercial do portal de teste durante a janela. Quem executa: Claude (comandos e
painel), Boni (colar segredos no Dokploy e confirmar a publicação na HubSpot).

## Passos

Registrar o horário (UTC) no início de cada passo.

1. **Congelar a Vercel.** `npx vercel@latest daemons scale worker iad1=0`. Conferir com
   `npx vercel@latest daemons instances ls worker` zero instâncias. No Neon, conferir zero
   jobs `active` no pg-boss e anotar o último `received_at` de `webhook_events_meta` e
   `webhook_events_hubspot` e o maior `created_at` de `messages`.
2. **Parar a homologação.** No Dokploy, Stop no "ZapSpot Release". Nenhum processo da VPS
   escreve no Postgres a partir daqui.
3. **Exportar o Neon.** Enviar a URL sem pool do Neon por `scp` para
   `/home/dev/zapspot-transfer/neon-url` (modo 600). No terminal do container Postgres:
   gerar chave em `/zapspot-transfer/final.key`, `pg_dump -Fc --no-owner --no-privileges`
   cifrado com `openssl enc -aes-256-cbc -pbkdf2` em `/zapspot-transfer/final.dump.enc` e
   anotar o `sha256sum`. Apagar `neon-url` logo em seguida.
4. **Restaurar na base final.** `createdb -U zapspot zapspot_piloto`. Listar o dump lendo o
   arquivo inteiro (ver o erro de pipe do ensaio), remover a entrada `SCHEMA - public` e
   restaurar com `pg_restore --single-transaction --exit-on-error --no-owner --no-privileges
   -L`. Rodar o SQL de posse do `zapspot_app` trocando `zapspot_integrado_ensaio` por
   `zapspot_piloto` e conferir que `public` e `pgboss` ficam 100% com `zapspot_app`. Rodar
   `ANALYZE`.
5. **Conferir a cópia.** Comparar contagens e conjuntos de IDs de `tenants`, `contacts_map`,
   `messages`, `message_attachments`, `webhook_events_meta`, `webhook_events_hubspot`,
   `workflow_action_callbacks` e `pgboss.job` entre o Neon e `zapspot_piloto`.
6. **Configurar a VPS para produção do piloto.** Boni troca `SENHA` no `.env.dokploy-corte`,
   cola o arquivo inteiro no Environment do "ZapSpot Release" e salva. Claude remove do
   Compose o bloco `environment` do worker (que força `fake`) e salva. Deploy.
7. **Verificar a VPS.** De fora: `/health`, `/ready` e `/health/sync` em 200; `/inbox` 200;
   `/api/inbox/session` 401. Logs: API e worker com adapters `real`, sem erro.
8. **Trocar callbacks.** Em `server/`: `npx tsx --env-file=../.env
   scripts/smoke/cutover-callbacks.ts https://zapspot.pingodeluz.com --apply`. Deve terminar
   com canal HubSpot, número e WABA na origem nova (leitura de volta).
9. **Publicar o app HubSpot.** Mesclar `cutover/vps-origin` no `main`, rodar de novo
   `verify-hubspot-origin.ts` e, em `hubspot-project/`, `hs project upload --account
   52159134`. Se a HubSpot pedir confirmação da troca de URL das ações de workflow, conferir
   o destino antes de confirmar. Conferir o build novo implantado no portal de teste.
10. **Reconciliar a janela.** No Neon, procurar eventos e mensagens posteriores aos marcos
    do passo 1. Se houver, comparar por ID com `zapspot_piloto` e tratar cada um antes de
    liberar (a Meta retenta webhooks; publicações na HubSpot se reprocessam só pela API).
11. **Aceite.** Uma entrada do WhatsApp aparece no Inbox Comercial e no card; uma resposta
    pelo Inbox Comercial chega até `delivered`; histórico igual no Inbox web; um modelo no
    mesmo thread. Workflows, catálogo e anexos em testes separados. Sem duplicatas.

## Rollback

- **Antes do passo 8 (nenhuma escrita na VPS com tráfego real):** `npx vercel@latest
  daemons scale worker --reset`, conferir uma instância saudável e voltar a operar na
  Vercel. A base `zapspot_piloto` fica parada para nova tentativa.
- **Depois do passo 8, antes de qualquer mensagem real na VPS:** rodar
  `cutover-callbacks.ts https://zapspot-pilot.vercel.app --apply`, voltar a publicar o app
  HubSpot a partir do `main` anterior ao merge (origem da Vercel) e religar o worker da
  Vercel com `--reset`.
- **Depois de mensagens reais na VPS:** congelar a VPS e preferir corrigir mantendo o
  Postgres da VPS. Voltar à Vercel exige levar uma cópia atualizada ao Neon e reconciliar
  jobs, IDs e recibos antes de reativar.

## Depois do aceite

- Acompanhar o primeiro backup agendado no R2, pools, CPU, memória e disco.
- Remover `/home/dev/zapspot-transfer/*.dump.enc`, as chaves temporárias e a montagem de
  transferência; apagar `zapspot_integrado_ensaio`.
- Manter o Neon intacto até o aceite completo; só então desligar o projeto da Vercel.
- Endurecer a rede: hoje o Postgres está na `dokploy-network` compartilhada. O Postgres do
  Dokploy roda como serviço Swarm, então uma rede exclusiva precisa ser overlay `attachable`.
- Configurar alerta externo para readiness, heartbeat atrasado e fila acumulada.
