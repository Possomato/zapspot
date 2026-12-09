# Verificação para abertura pública

Data: 2026-12-09. Base: `fd4542f`, com as correções de dependências e
documentação descritas abaixo. O GitHub já reportava o repositório como público
nesta sessão; a verificação não mudou a visibilidade.

## Conteúdo e histórico

- Gitleaks 8.30.1 executado com `--all` e saída sanitizada: 88 commits
  examinados pelo scanner; dois alertas no teste de assinatura HubSpot.
  Ambos correspondem ao segredo fictício do exemplo Java da
  [documentação oficial](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/request-validation),
  confirmado na fonte nesta data. Nenhum segredo real identificado pelo scanner.
- Comparação adicional de dez valores sensíveis da configuração local contra
  os blobs alcançáveis por todas as refs locais: nenhuma correspondência.
  Valores não foram impressos nem incluídos neste relatório.
- A checagem inclui as branches remotas `main`, `dev-inbox-web` e
  `cutover/vps-origin`. Não há tags remotas. Abertura do repositório também
  expõe essas variantes e o histórico, não apenas o checkout da main.
- Busca complementar no histórico por tokens Meta, chaves privadas e caminhos
  secretos completos do webhook não encontrou ocorrências. Não foram encontrados
  arquivos `.env`, caches locais de OAuth, chaves privadas ou dumps versionados
  pelos nomes procurados. `.env.example` usa marcadores de configuração.
- Existem metadados do piloto em documentação/histórico e endereço pessoal de
  suporte em versões antigas. IDs de apps/contas não são credenciais, mas esses
  dados também se tornam públicos. Não houve remoção nem reescrita de histórico.
- `.env`, caches locais de smoke/OAuth e `.hsaccount` estão ignorados pelo Git.
  Arquivos de pesquisa não rastreados no workspace não fizeram parte do checkout
  testado. Não devem ser incluídos inadvertidamente no commit de publicação.

Essas buscas reduzem o risco de exposição; não comprovam ausência absoluta
de segredos ou dados pessoais. Não abrangem logs de Actions, discussões,
anexos, releases ou refs que não tenham sido disponibilizadas pelo remoto.

## Dependências

Auditoria dos lockfiles depois das atualizações, incluindo desenvolvimento:

| Conjunto | Antes | Depois |
| --- | --- | --- |
| Raiz/server, incluindo desenvolvimento | 11 alertas | 0 |
| Raiz/server, com `--omit=dev` | 0 | 0 |
| Card HubSpot | 0 | 0 |

Correções pontuais: `tsx` 4.19.2 → 4.23.15, `node-pg-migrate` 7.9.1 → 9.0.1
e Vitest 2.1.4 → 4.1.12. O lockfile remove as dependências transitivas
vulneráveis; não houve supressão de alertas ou uso de `npm audit fix --force`.
Nenhuma versão de dependência de produção mudou. `npm ci` e `npm audit`
concluíram sem alertas de segurança na cópia corrigida. A CI passou a executar
`npm audit --audit-level=moderate`.

O requisito declarado foi ajustado para Node.js 22.13+ para refletir os engines
das dependências. A migração foi conferida com o
[guia oficial](https://salsita.github.io/node-pg-migrate/upgrading) e o
[guia do Vitest 4](https://v4.vitest.dev/guide/migration.html).

## Instalação e testes locais

Executados em cópia de `git archive HEAD` da base `fd4542f`, com aplicação
das atualizações de manifests e lockfile desta revisão, sem arquivos ignorados
do operador, com configuração sintética e Postgres 16.16 descartável em porta separada:

- `npm ci` concluído, sem alertas de segurança.
- Todas as 11 migrações aplicadas em banco vazio com `node-pg-migrate` 9.0.1.
  Segunda execução sem migrações pendentes. O migrador atualizado também
  reconheceu, sem reaplicar, o banco descartável migrado anteriormente pela v7.
- `setup check` aprovado; `setup status` retornou `installed: false` com IDs
  sintéticos; `setup help` exibiu os comandos. `status` rejeitou configuração
  sem IDs de portal/app, como exige o código. `--help` não é aceito; use `help`.
- Build e typechecks de runtime/scripts passaram em Node 22.13.0, 22.23.5 e 25.2.1.
- 206 testes passaram em cada uma dessas três versões, incluindo os testes
  Postgres, com `TEST_DATABASE_URL` apontando exclusivamente ao banco descartável.
- Instalação das dependências do card e seu typecheck passaram.
- Runtime compilado iniciou API e worker juntos em fake/fake. `/health`,
  `/ready` e `/health/sync`: HTTP 200. `/`, `/onboarding` e `/inbox`: HTTP 404.

## Chamadas reais e aceite integrado

Nenhuma chamada real à Meta ou HubSpot, autorização OAuth, alteração de
callback ou envio de mensagem foi realizado nesta verificação. O novo caminho
de instalação ainda precisa ser aceito em portal/número de teste. Permanecem
as pendências de tier HubSpot e esquema de assinatura do callback do canal.

## Recomendação

A main está preparada para divulgação pública como **versão experimental para
testes**: dependências auditadas sem alertas, instalação local e suíte aprovadas,
e histórico sem segredos reais identificados nas buscas descritas. O README
explicita o estágio, os ativos de teste e os limites da validação. As outras
branches preservam versões anteriores e não receberam estas atualizações.

A pendência do aceite real do novo setup permanece explícita e impede apresentar
o projeto como pronto para produção. Publicar este código não equivale a
aprovação Meta nem a listagem no Marketplace; cada operador continua responsável
por configurar e validar seus próprios apps e ativos, conforme o guia.

Próximo passo funcional: executar o aceite real já planejado em ativos de teste
separados, com destinatário autorizado. Esta sessão não alterou contas, callbacks,
credenciais ou a branch `dev-inbox-web`.
