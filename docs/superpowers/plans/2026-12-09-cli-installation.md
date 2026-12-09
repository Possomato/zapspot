# Instalação por IA sem site

Objetivo aprovado: remover site e distribuição Docker da main; preservar dev-inbox-web.

- [x] Remover frontend, rotas de site, previews, deploys de imagens e Compose.
- [x] Reaproveitar instalação OAuth e conexão Meta/canal em CLI local, sem novos endpoints externos.
- [x] Documentar Node.js, Postgres, HTTPS, apps próprios, checagens e operação no guia-agents.md.
- [x] Atualizar README, AGENTS, CLAUDE, arquitetura, status e verificar runtime e scripts.

API e worker continuam juntos por padrão. Credenciais ficam no ambiente e criptografadas no banco.
OAuth usa callback temporário com state aleatório: localhost em testes e HTTPS via proxy fora deles. Chamadas externas de setup exigem --apply.
A branch dev-inbox-web não recebe alteração. Migrações históricas são preservadas.
