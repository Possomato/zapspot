# ZapSpot

Conecte a WhatsApp Cloud API ao Inbox da HubSpot. O ZapSpot é instalado e operado
pela própria empresa ou por sua agência. Cada instalação usa um portal HubSpot,
um número WhatsApp, apps próprios e um banco separado. O ZapSpot não cobra mensalidade.
O operador assume os custos de infraestrutura, HubSpot e Meta.

A equipe pode atender pelo Inbox da HubSpot ou pelo Inbox web opcional do
ZapSpot. No Inbox web, o atendente consulta e edita campos de contatos, negócios,
leads e empresas vinculados à sua carteira. O telefone do contato fica em
leitura e a disponibilidade de Leads depende do portal.

## Experimente localmente

Com Node.js 22 ou superior, npm e acesso ao repositório privado, execute:

```sh
git clone https://github.com/Possomato/zapspot.git
cd zapspot
npm ci
npm run preview:site -- --inbox
```

Abra [o Inbox de demonstração](http://127.0.0.1:4174/inbox). Use o ID `1` e a
chave abaixo. A demonstração usa dados em memória e dispensa banco, `.env` e
contas externas.

```text
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
```

## Instale uma instância

Use Docker Compose, um domínio com HTTPS e contas HubSpot e Meta de teste.
O [guia de instalação](docs/self-hosting.md) cobre migração do banco, configuração
dos apps, assistente, chaves do Inbox, primeiro teste e backups. O fluxo de
mensagens depende de um canal personalizado conectado ao Inbox da HubSpot.
Confirme a disponibilidade do recurso e dos escopos no seu portal de teste.

Veja [os campos editáveis e a política de acesso](docs/inbox-crm.md) e
[o estado da validação](docs/status.md).

## Licença

[MIT](LICENSE)
