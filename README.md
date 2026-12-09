# ZapSpot

Integração self-hosted entre a WhatsApp Cloud API e o Inbox da HubSpot, para
desenvolvedores e agências HubSpot. A equipe atende no Inbox nativo, no card
do CRM e nos workflows da HubSpot.

Cada empresa opera sua instalação, banco, domínio, app OAuth HubSpot, app Meta
e número WhatsApp. O ZapSpot não cobra mensalidade; infraestrutura, plano
HubSpot e uso da Meta podem gerar custos.

**Versão experimental para testes.** Use portal HubSpot e número Meta de teste,
com apps e credenciais próprios. A instalação local foi validada com adapters
simulados; o novo setup por CLI ainda precisa de aceite ponta a ponta com as
plataformas. Consulte a [verificação de publicação](docs/public-release-check.md)
antes de instalar. Ainda não há recomendação de uso em produção.

## Instale com sua IA

Clone o repositório e abra a pasta no Claude Code, Codex ou outra ferramenta
capaz de ler o projeto e executar comandos:

```sh
git clone https://github.com/Possomato/zapspot.git
cd zapspot
```

Peça à IA:

> Leia AGENTS.md e guia-agents.md e me ajude a instalar o ZapSpot em um ambiente
> de teste. Confira os pré-requisitos, configure os apps e valide o fluxo de
> mensagens por etapas, sem expor credenciais.

O [guia para agentes](guia-agents.md) também pode ser seguido manualmente.
Requisitos: Node.js 22.13+, npm, Postgres 16+ e uma origem HTTPS para a integração.
Você escolhe onde hospedar. A main distribui a integração, sem site ou
configuração Docker. A variante experimental com Inbox web está em
[`dev-inbox-web`](https://github.com/Possomato/zapspot/tree/dev-inbox-web).
Essa branch preserva uma versão anterior; as correções e a validação de
publicação atuais se aplicam à `main`.

## Desenvolvimento

```sh
npm ci
# Prepare .env e um banco conforme o guia antes de migrar ou iniciar.
npm run build
npm run dev
```

Consulte [o estado da validação](docs/status.md) e
[a arquitetura](docs/architecture.md). Disponibilidade de Custom Channels,
escopos e plano HubSpot precisa ser confirmada no portal de teste. Apps e
contas próprias continuam sujeitos às regras e verificações das plataformas.

## Licença

[MIT](LICENSE)
