# ZapSpot self-hosted com Inbox nativo da HubSpot

Decisão do Boni em 2026-12-09. A versão principal integra o WhatsApp Cloud API
ao Inbox nativo da HubSpot. A variante experimental com Inbox web e edição
de CRM está no branch `dev-inbox-web`.

## Instalação e operação

Cada empresa opera sua instância com origem HTTPS, banco Postgres, portal
HubSpot, app OAuth HubSpot, app Meta e número WhatsApp próprios. O Compose sobe
site, API, worker e banco. A migração termina antes da API e do worker. O
operador mantém backups e guarda a chave de criptografia separadamente.

O assistente usa credencial administrativa para instalar ou reconectar o OAuth
HubSpot, configurar os ativos da Meta e escolher o Inbox nativo. Ele valida a
relação entre app, token e número, armazena credenciais cifradas e preserva uma
conexão repetida com os mesmos ativos. A troca do número ativo depende de
ação deliberada do operador.

## Atendimento

A equipe recebe e responde pelo Inbox nativo. Os cards de Contato, Negócio,
Lead e Empresa abrem a conversa do contato associado nos layouts suportados.
A política de acesso do card verifica a carteira por proprietário ou gestor.
A HubSpot administra o acesso e a atribuição no seu Inbox. Os workflows nativos
podem disparar templates aprovados ou texto conforme a janela da Meta.

A interface pública da instância apresenta o produto e encaminha o administrador
para o assistente. Login, carteiras, conversas e edição de propriedades do CRM
ocorrem na HubSpot. O worker preserva a publicação de saídas do card e dos
workflows no Inbox nativo, dentro do portal configurado. As configurações
legadas de espelhamento por contato e pasta por portal continuam disponíveis.

## Aceite, GitHub e licença

O [guia self-hosted](../../self-hosting.md) descreve a instalação e o primeiro
teste. O aceite usa portal e número de teste. A verificação local cobre
adapters fake, contratos HTTP, Postgres, fila e builds. O aceite externo
confirma uma entrada WhatsApp, a resposta no mesmo thread e o recibo da Meta.
O [status](../../status.md) separa as evidências. A licença escolhida é MIT.
A publicação da versão principal e da variante de desenvolvimento segue a
decisão explícita do Boni.
