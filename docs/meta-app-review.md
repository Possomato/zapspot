# ZapSpot — roteiro do App Review da Meta

> Documento histórico da variante com Embedded Signup. A distribuição atual
> usa apps próprios de cada operador e instalação por CLI. Siga
> [guia-agents.md](../guia-agents.md); os ativos e URLs do piloto abaixo não são
> configuração para uma nova instalação.

Objetivo: obter **acesso avançado** a `whatsapp_business_messaging` e
`whatsapp_business_management` no app Meta `1585311196219909`, para que clientes
conectem o próprio número pelo Embedded Signup. Sem isso, a janela da Meta mostra
"<empresa> não pode integrar clientes no momento" (visto em 2026-12-05).

Fonte das regras: doc da Meta, checada em 2026-12-05.
[App Review](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/app-review.md) ·
[Get started for Tech Providers](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers.md).
Reconfirme antes de enviar.

## 1. Ordem obrigatória

1. **Verificação da empresa** (portfólio Inob, `630652490851373`). A Meta exige a
   empresa verificada antes de iniciar o App Review. Meta Business Suite →
   Central de Segurança → Verificação da empresa. A Meta estima de 2 a 10 dias úteis.
2. **Integração como Tech Provider.** App Dashboard → Casos de uso → WhatsApp
   (Personalizar) → "Torne-se um Provedor de Tecnologia" → **Independent Tech
   Provider**. Exige aceitar os termos da Meta.
3. **Configurações básicas do app** (seção 2).
4. **App Review** com um vídeo e uma descrição por permissão (seções 3 e 4).
   Botão "Begin App Review" na mesma página do Tech Provider. Envio em rascunho
   não é analisado. A Meta cita cerca de 24 h de prazo médio.

## 2. Configurações básicas do app (pendentes)

Em App Dashboard → Configurações do app → Básico, em 2026-12-05 estavam vazios:

| Campo | Situação | Sugestão |
|---|---|---|
| URL da Política de Privacidade | salva em 2026-12-05 | usar `https://zapspot.pingodeluz.com/privacidade` |
| URL dos Termos de Serviço | salva em 2026-12-05 | usar `https://zapspot.pingodeluz.com/termos` |
| Exclusão de dados do usuário | salva em 2026-12-05 | `https://zapspot.pingodeluz.com/privacidade#exclusao-de-dados` |
| URL do site (plataforma web) | salva em 2026-12-05 | `https://zapspot.pingodeluz.com` |
| Ícone do app e categoria | salvos em 2026-12-05 (Negócio e Páginas) | ícone [docs/assets/zapspot-icon-1024.png](assets/zapspot-icon-1024.png); categoria "Negócios e páginas" ou equivalente |

A política de privacidade e os termos são textos jurídicos: o Boni decide o
conteúdo. A página de suporte já existe em `/ajuda/suporte`.

## 3. Vídeos (um por permissão, sem misturar)

Regras da Meta: gravação de tela, não captura estática. Pode ser do computador ou
do celular. **Não** juntar as duas permissões no mesmo vídeo. A doc não fixa
formato, idioma ou legenda. Recomendação: MP4, 1–3 min, interface em inglês se
possível, ou legendas curtas em inglês explicando cada passo.

Use só o portal de teste do piloto (`52159134`) e o número de teste. Não mostre
tokens, o `.env`, dados de clientes reais ou números pessoais sem desfoque.

### Vídeo 1 — `whatsapp_business_messaging`

A Meta pede: mensagem criada e enviada **pelo seu app** e recebida no cliente do
WhatsApp (celular ou web).

1. Abra a HubSpot do portal `52159134` → Inbox Comercial (em "Tudo aberto").
   Mostre que a conversa está no canal "ZapSpot WhatsApp".
2. Em paralelo, deixe visível o WhatsApp do celular de teste (espelhamento de tela
   ou WhatsApp Web numa segunda janela).
3. No Inbox, digite "Hello from ZapSpot — App Review test" e envie.
4. Mostre a mensagem chegando no WhatsApp do celular.
5. (Opcional, reforça o caso de uso) Responda pelo celular e mostre a resposta
   aparecendo no Inbox.
6. (Opcional) Abra o registro do contato e envie pelo card "ZapSpot"; mostre a
   chegada no celular.

Para enviar pelo Inbox, a janela de 24 h precisa estar aberta: mande uma mensagem
do celular antes de gravar.

### Vídeo 2 — `whatsapp_business_management`

A Meta pede um vídeo do seu app **ou do WhatsApp Manager** criando um modelo de
mensagem. O ZapSpot só lista modelos, não cria. Por isso, grave no WhatsApp
Manager e depois mostre o ZapSpot usando o modelo:

1. WhatsApp Manager → Gerenciar modelos → Criar modelo (categoria Utility),
   nome `zapspot_app_review_demo`, idioma `en_US`, corpo curto. Envie para análise.
2. Mostre o modelo na lista (pendente ou aprovado).
3. Na HubSpot, abra um workflow com a ação "ZapSpot · Enviar template de WhatsApp"
   e mostre o seletor listando os modelos da conta. Isso evidencia a leitura dos
   ativos da WABA pelo app.
4. (Opcional) No card do contato, mostre a lista de modelos aprovados.

## 4. Descrições (copiar e colar em inglês)

### `whatsapp_business_messaging`

> ZapSpot is a HubSpot app that connects a business's WhatsApp Business number to
> the HubSpot conversations inbox. After a business onboards through Embedded
> Signup on our website, our server uses this permission to send the messages that
> its agents write in the HubSpot inbox or in the ZapSpot card on a contact record,
> to send approved template messages triggered by the business's own HubSpot
> workflows, to upload and download message media (images, documents, audio), and
> to register the onboarded phone number for Cloud API. Incoming messages arrive
> by webhook and are shown in the business's HubSpot inbox, where agents reply.
> Agents use only HubSpot; ZapSpot sends each message on their behalf through the
> Cloud API with the business's own token.

### `whatsapp_business_management`

> After a business onboards through Embedded Signup, ZapSpot uses this permission
> to access only the WhatsApp Business Account the business shared with us. We
> subscribe our app to the account's webhooks (subscribed_apps) so incoming
> messages and status updates reach the business's HubSpot inbox. We read the
> account's phone numbers to link the onboarded number to the business's HubSpot
> account. We read the account's approved message templates so agents and HubSpot
> workflows can choose a template to send. ZapSpot does not create, edit or delete
> templates; businesses manage templates in WhatsApp Manager.

Uso real no código (para conferir antes de enviar):
`/{waba}/subscribed_apps` e `/{waba}/phone_numbers`
([meta-embedded-signup.ts](../server/src/adapters/meta/meta-embedded-signup.ts)),
`/{waba}/message_templates`
([whatsapp-workflow-templates.ts](../server/src/adapters/meta/whatsapp-workflow-templates.ts)),
`/{phone}/messages` e `/{phone}/media`
([real-meta-client.ts](../server/src/adapters/meta/real-meta-client.ts)) e
`/{phone}/register`
([meta-phone-registration.ts](../server/src/adapters/meta/meta-phone-registration.ts)).

## 5. Depois da aprovação

- Conferir que as duas permissões aparecem como "Acesso avançado".
- Refazer a Tarefa 15 no portal `52417637`: Embedded Signup com outro número,
  Inbox, troca de mensagens e regressão do piloto. O roteiro está em
  [smoke/README.md](../server/scripts/smoke/README.md#onboarding-público-em-portal-de-teste).
- Lacuna conhecida: o token de 60 dias do Embedded Signup ainda não é renovado.
