# ZapSpot

Conecte a WhatsApp Cloud API ao Inbox da HubSpot. O ZapSpot é instalado e operado
pela própria empresa ou por sua agência. Cada instalação usa um portal HubSpot,
um número WhatsApp, apps próprios e um banco separado. O ZapSpot não cobra mensalidade.
O operador assume os custos de infraestrutura, HubSpot e Meta.

A equipe atende no Inbox nativo da HubSpot. O card do ZapSpot mantém o
histórico e permite responder pelo registro. Os workflows da HubSpot podem
enviar texto ou templates conforme a janela de atendimento da Meta.

## Experimente localmente

Com Node.js 22 ou superior, npm e acesso ao repositório privado, execute:

```sh
git clone https://github.com/Possomato/zapspot.git
cd zapspot
npm ci
npm run preview:site
```

Abra [a prévia local do site](http://127.0.0.1:4173/). A prévia mostra a
página inicial e dispensa banco, `.env` e contas externas.

## Instale uma instância

Use Docker Compose, um domínio com HTTPS e contas HubSpot e Meta de teste.
O [guia de instalação](docs/self-hosting.md) cobre migração do banco, configuração
dos apps, assistente, primeiro teste e backups. O fluxo de
mensagens depende de um canal personalizado conectado ao Inbox da HubSpot.
Confirme a disponibilidade do recurso e dos escopos no seu portal de teste.

Veja [o estado da validação](docs/status.md).

## Licença

[MIT](LICENSE)
