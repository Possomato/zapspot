# Distribuição self-hosted do ZapSpot

[Desenho atualizado](../specs/2026-12-09-self-hosted-inbox-design.md) ·
[Guia de instalação](../../self-hosting.md) · [Status](../../status.md)

## Implementação da versão principal

1. Preservar a instalação com apps próprios e o assistente de administração.
   Validar OAuth por portal, configuração autenticada da Meta e conexão do
   canal ao Inbox da HubSpot.
2. Preservar Inbox nativo, card do CRM e workflows. Retirar da versão
   principal as rotas, assets, autenticação, editor e demo do Inbox web.
   Manter os escopos de leitura dos cards e os escopos da instalação,
   das ações e da mídia. Escopar o espelhamento de saídas ao portal único
   configurado e preservar a configuração legada por contato.
3. Alinhar README, guia, smoke tests e configuração de origem. Preservar
   histórico de migrations e manter a variante experimental em `dev-inbox-web`.
4. Rodar suíte com Postgres descartável, checks TypeScript e builds.
   Confirmar site, rejeição de rotas antigas e disponibilidade do assistente.

## Aceite externo

Use uma conta HubSpot de teste, um número Meta de teste e uma origem HTTPS.
Complete a instalação, receba texto no Inbox nativo e responda no mesmo thread.
Confirme a entrega pela Meta. Verifique o card, o espelhamento e as ações de
workflow quando habilitados. Registre o resultado em `docs/status.md`.
