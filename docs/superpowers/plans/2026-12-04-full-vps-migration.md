# Plano de implementação da migração integral para a VPS

> Para executar o plano em uma sessão, use a habilidade `superpowers:executing-plans`. Cada etapa tem uma verificação antes da próxima.

O objetivo é transferir o site Next.js, o Inbox web, a API, o worker e o banco de teste para o Dokploy. O Traefik publica uma única origem HTTPS. O Fastify e o worker usam o mesmo PostgreSQL privado, com pg-boss e anexos preservados. Backups ficam fora da VPS.

[Arquitetura do piloto](../../architecture.md#vps-com-dokploy) · [Estado atual](../../status.md)

## Pré-requisitos e pontos de revisão

- [ ] Confirmar o subdomínio, o acesso administrativo ao Dokploy por uma conexão segura e um destino S3/R2 privado. A conta SSH `dev` foi verificada e não tem acesso ao Docker. Manter o projeto ZapSpot separado dos serviços existentes.
- [ ] Confirmar acesso exclusivamente ao app, portal e número de teste. O Postgres no Neon está em 18.7. Em 2026-12-04, a base integrada tinha cerca de 11 MB, 31 mensagens e 9 anexos. Medir novamente antes do corte.
- [ ] Registrar horários, versão e endpoints atuais da Vercel, HubSpot e Meta para rollback. Preservar as chaves de criptografia e de assinatura em um gerenciador de segredos. Nunca colocá-las em arquivos versionados, logs ou URLs de conexão exibidas.
- [ ] Revisar os riscos de duas bases recebendo escritas, jobs com resultado incerto, perda do volume do Postgres 18, proxy alterando corpos assinados e concorrência de CPU com o FFmpeg.

## 1. Preparar o release e a origem

Arquivos previstos: `compose.dokploy.yml`, `web/Dockerfile`, `web/next.config.mjs`, `.env.example`.

- [ ] Usar a imagem do backend existente em `server/Dockerfile.vercel` para API e worker. Criar a imagem Next com o lockfile do web e publicar ambas fora da VPS para `linux/amd64`. Fixar os digests no deploy.
- [ ] Adicionar o serviço `web` ao Compose. Publicar apenas o `web` via Traefik HTTPS. Usar `ZAPSPOT_LOCAL_API_ORIGIN=http://api:3000` no build do Next e acrescentar rewrites para `/inbox`, `/api/inbox/:path*`, os dois assets do Inbox, `/ready` e `/health/sync`. Preservar as rotas de OAuth, CRM, webhooks e workflows que já existem.
- [ ] Validar o Compose resolvido e rodar build, typechecks e testes com Postgres isolado. Em homologação, exigir GET 200 para home, Inbox e health, sessão sem login 401 e leitura assinada válida. Validar uploads em partes, áudio e download privado. Diante de incompatibilidade do proxy com assinatura ou mídia, rotear os mesmos caminhos diretamente ao Fastify no Traefik e repetir os testes.

## 2. Provisionar e ensaiar o banco

- [ ] Criar Postgres 18 dedicado no Dokploy, com patch atual fixado, volume persistente em `/var/lib/postgresql`, rede privada e porta 5432 interna. Separar a conta administrativa do papel da aplicação. Dar ao papel do app as permissões necessárias em seu próprio banco para iniciar pg-boss. Usar SCRAM e verificar que somente os serviços do ZapSpot acessam o banco.
- [ ] Como ponto de partida para a VPS de 1 vCPU e 3,8 GiB, configurar `shared_buffers=128MB`, `work_mem=4MB` e `max_connections=40`. Conferir o total de conexões dos pools da API, worker, migrador e backup antes do corte. Manter durabilidade e autovacuum habilitados. Ajustar com métricas, processamento de áudio e espaço de disco.
- [ ] Exportar a base integrada pelo endpoint sem pool com o cliente 18, usando `pg_dump -Fc --no-owner --no-privileges`. Guardar o dump criptografado e registrar o checksum. Restaurar em uma base vazia de ensaio com `pg_restore --single-transaction --exit-on-error --no-owner --no-privileges`. Se a imagem já tiver criado o schema `public`, excluir só a entrada CREATE SCHEMA correspondente da lista do restore. Conferir extensões e proprietários.
- [ ] Comparar contagens e conjuntos de IDs de tenants, contatos, canais, mensagens, anexos, webhooks, callbacks e jobs. Testar leitura de anexos e carregamento das credenciais pelo processo autorizado, sem expor valores. Rodar migrations pendentes e `ANALYZE`, e registrar o tempo de restore. Usar adapters fake no ensaio.
- [ ] Configurar backup diário fora da VPS para o Postgres do ZapSpot. Fazer backup manual e restaurar em outra base. Meta inicial proposta de perda de dados em desastre de até 24 horas e recuperação em até 2 horas, medidas durante o ensaio. Durante o corte, manter a última cópia consistente da origem e do destino.

## 3. Trocar a base ativa e os callbacks

- [ ] Combinar a janela com o operador. Desabilitar envios pelo CRM e Inbox web durante a troca. Preparar a manutenção para devolver 503 nas rotas que escrevem quando o lado antigo for congelado. Planejar confirmação ou reenvio controlado para eventos HubSpot que não aparecerem no log do ZapSpot. A Meta documenta retentativas, mas a mudança de callback precisa ser verificada por leitura.
- [ ] Drenar a fila e resolver envios com aceite incerto. Parar o Daemon da Vercel e verificar zero instâncias, zero jobs ativos e ausência de novas escritas antes da exportação final. Se restarem jobs agendados e válidos, preservar o schema e os estados do pg-boss no dump. Registrar IDs e horários de corte.
- [ ] Restaurar a cópia final em um banco vazio na VPS. Repetir as comparações do ensaio. Configurar a API e o worker para o mesmo banco e a nova origem. Subir o worker na VPS só depois de confirmar a parada do antigo.
- [ ] Verificar `/health`, `/ready` e `/health/sync` de fora da VPS. Atualizar no app HubSpot a origem do card, URLs permitidas, OAuth e workflows. Rodar `node --import tsx server/scripts/smoke/verify-hubspot-origin.ts "$PILOT_ORIGIN"` e publicar apenas no portal de teste. Atualizar e ler de volta o callback do canal HubSpot e os callbacks da Meta nos níveis de app, WABA e número.
- [ ] Liberar o envio depois de validar o novo login, uma entrada do WhatsApp, uma resposta do Inbox Comercial até `delivered`, texto pelo card, o mesmo histórico no Inbox web e um modelo no mesmo thread. Verificar os dois workflows, o catálogo e os anexos em testes separados. Conferir ausência de duplicatas. Configurar alerta externo para falhas de readiness, heartbeat atrasado e fila acumulada.

## 4. Rollback e encerramento

- [ ] Antes da primeira escrita na VPS, voltar os callbacks e o app HubSpot para a origem anterior, reabrir o Neon e religar um único worker na Vercel.
- [ ] Depois da primeira escrita, congelar a VPS antes de qualquer rollback. Preferir corrigir o deploy mantendo o Postgres da VPS. Se voltar tudo à Vercel, transferir uma cópia consistente atualizada para um destino Neon validado e reconciliar jobs, IDs e recibos antes de reativar. A cópia antiga deixa de representar o histórico.
- [ ] Acompanhar um ciclo de backup, saturação dos pools, CPU, memória, disco e saúde da fila. Preservar o Neon para recuperação enquanto o aceite estiver em andamento. Remover o deploy operacional antigo somente depois de confirmar estabilidade e restauração.

[Imagem oficial do PostgreSQL](https://hub.docker.com/_/postgres) · [Exportação PostgreSQL](https://www.postgresql.org/docs/18/app-pgdump.html) · [Backups no Dokploy](https://docs.dokploy.com/docs/core/databases/backups)
