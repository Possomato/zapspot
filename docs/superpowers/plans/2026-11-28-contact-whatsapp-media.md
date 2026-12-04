# Plano de implementação de mídia no card de WhatsApp

## Resultado esperado

No card de Contatos, o atendente autorizado pode receber e enviar uma foto, um áudio ou um documento por mensagem. O histórico mostra a autoria, o horário, o anexo e o recibo aplicável. A foto tem prévia quando o componente permitir, o áudio pode ser ouvido ou aberto e o documento tem nome e ação de download. O campo de mensagem continua no registro, com as quatro mensagens mais recentes por padrão e expansão para o histórico completo.

Para o primeiro piloto, usar JPEG/PNG, MP3 e OGG/Opus compatível com a Meta, e PDF. O áudio de saída será enviado como arquivo selecionado. Gravação pelo microfone, vídeos e expansão para outros formatos ficam para etapas futuras. Os formatos e o comportamento de prévia são propostas para o piloto.

## 1. Validar upload e acesso privado na HubSpot

**Evidência de 2026-11-28:** o build nº 20 renderizou o FileUpload e o FileViewer no
CRM. O upload de um PDF fictício de 1.100.620 bytes retornou metadados e um link
de redirecionamento. Uma requisição anônima ao URL sem query recebeu HTTP 400,
o que não comprova a política de acesso ao binário. O próprio card informou que
o arquivo também pode ser acessado por usuários do portal via Gerenciador de Arquivos.
O seletor nativo não demonstrou isolamento por carteira. A prova foi retirada e
o build nº 19 restaurado.

- [ ] Criar uma prova descartável no portal de teste `52159134`. Usar apenas fixtures fictícias, inclusive um PDF válido acima de 1 MB. Testar `FileUpload` e `FileViewer` do SDK instalado em `crm.record.tab`, sem anexar automaticamente ao registro. Confirmar se o upload retorna um ID utilizável pelo backend, quem pode resolver esse ID e o que ocorre ao cancelar a seleção.
- [ ] Verificar a visibilidade real no Files. Tentar abrir o URL sem sessão, com outro usuário e com outro portal. Confirmar se o backend consegue ler o arquivo privado com o escopo mínimo e comprovar a origem autorizada do upload. Um ID de arquivo válido no mesmo portal, sozinho, não prova vínculo com o usuário ou a conversa.
- [ ] Validar `Image` e links de áudio/documento no card contra uma URL temporária de teste. Registrar se a prévia funciona no CRM, se o player precisa ser aberto no navegador e se um link vencido é substituído ao reabrir a mensagem. Medir com a prévia desativada e com a prévia ativa.
- [ ] Escolher o transporte com base na prova. Preferir o seletor nativo se ele assegurar upload privado e vínculo verificável. Se falhar, testar uma ação **Anexar** que abre só o seletor hospedado pelo ZapSpot, com upload direto para armazenamento privado por autorização curta de uso único e confirmação pelo backend. A conversa, o histórico e o envio continuam no card. Se o seletor auxiliar também falhar no CRM, registrar o bloqueio do envio de arquivos locais e seguir com o recebimento em paralelo.

**Aceite da etapa:** upload de teste acima de 1 MB funciona, os bytes ficam privados e a autorização do usuário e do contato pode ser verificada antes de aceitar o anexo. O `hubspot.fetch()` leva apenas metadados para o backend. [UI Extensions da HubSpot](https://developers.hubspot.com/docs/apps/developer-platform/add-features/ui-extensions/overview) · [Files API](https://developers.hubspot.com/docs/api-reference/latest/files/guide)

## 2. Receber e persistir mídia

**Evidência de 2026-11-28:** o build nº 21 recebeu áudio OGG/Opus, foto JPEG e PDF
pela Meta real. Os três foram persistidos privadamente e apareceram no card.
A foto abriu, o player de áudio carregou e o link de PDF apareceu no navegador.
A conclusão do download do PDF não foi confirmada pela automação. O recebimento
de mídia no Inbox Comercial ainda depende da validação do Custom Channel.

- [ ] Reaproveitar webhook assinado, pg-boss, resolução de contato e roteamento por tenant e número. Estender o worker inbound para `image`, `audio` e `document`. Recebimento só de mídia também abre ou renova a janela com o timestamp da mensagem. Uma mensagem atrasada não pode encurtar a janela já existente.
- [ ] Reaproveitar `messages` e `message_attachments`. Persistir o vínculo com a mídia, tipo, nome seguro quando disponível, tipo MIME e tamanho. Adicionar em migration apenas os campos necessários para referência privada e estado do anexo. Gravar mensagem e vínculo sem duplicar por `wamid`, inclusive em eventos concorrentes e retomada após falha.
- [ ] No worker, baixar os bytes com o token do tenant e guardar em armazenamento privado, sem depender do URL efêmero da Meta para o histórico. Impor limites durante a transferência e validar conteúdo e formato. Obter novo URL em falha de expiração. Separar erro transitório de formato inválido ou mídia indisponível e exibir estado útil no card. Para preservar o fluxo atual do Inbox Comercial, validar a publicação com anexos privados do Custom Channel antes de habilitá-la.

**Aceite da etapa:** cada um dos três tipos chega ao card uma vez, mesmo com replay do webhook. O histórico abre o arquivo persistido quando o URL original expira, e o fluxo de texto e a janela continuam funcionando. [Mídia na WhatsApp Cloud API](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media)

## 3. Enviar pelo card

**Evidência de 2026-11-28:** seletor privado, rascunho, fila e envio por ID
publicados no portal de teste. O PDF sintético de 1,10 MB saiu pelo Chrome.
Foto e áudio saíram pelas rotas assinadas do card. A Meta devolveu recibo
`delivered` para os três tipos após o restabelecimento do túnel. A rota pública
do histórico retornou os arquivos enviados e seus hashes coincidiram com
as fixtures. Passaram 128 testes locais com Postgres. O limite do seletor
do piloto é 16 MB, sujeito ao limite menor de 5 MB para fotos.

- [ ] No compositor de `ContactWhatsAppCard.tsx`, adicionar **Anexar** com um arquivo por mensagem, nome, ação de remover e estados de upload, envio e erro. Fotos e PDFs podem usar legenda quando suportada. Se houver texto junto de um áudio, manter o rascunho separado para que o usuário decida enviá-lo.
- [ ] No Fastify, reaproveitar verificação da assinatura da HubSpot, isolamento por conta e autorização por responsável ou gestor. Validar que o upload pertence à sessão autorizada daquele contato, validar formato e tamanho, e revisar a janela e o destinatário antes do disparo. Guardar somente referências internas no histórico.
- [ ] Reservar o envio com a chave de idempotência e a identidade do autor, reaproveitando o caminho de envio do card. Enfileirar a transferência quando ela puder ultrapassar o tempo da requisição. No worker, enviar o binário à API de mídia da Meta e usar o ID retornado para enviar a mensagem. Persistir o `wamid` e refletir os recibos já recebidos pelo webhook. Se o resultado do envio for ambíguo, manter “Envio não confirmado” e evitar reenvio automático quando houver risco de duplicação.

**Aceite da etapa:** cada tipo sai do card e abre no aparelho de teste. Um clique duplo gera um único envio. Arquivo inválido e janela fechada produzem feedback no card. A disponibilidade para envio é verificada no servidor. [Mídia na WhatsApp Cloud API](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media)

## 4. Exibir anexos e validar regressões

- [ ] Incluir metadados de anexos no histórico com o cursor atual, preservando mensagens de texto antigas. Autorizar a abertura por tenant, contato, mensagem e usuário. Emitir acesso temporário só após a checagem e evitar registrar URLs temporários, tokens ou conteúdo de clientes. Documentar a validade do link e o efeito de uma troca de proprietário sobre um link já emitido.
- [ ] Exibir miniatura da foto quando a prova permitir, ação de abrir ou ouvir para o áudio e nome com download para o documento. Mostrar erro recuperável quando o preview falhar. Validar que uma mensagem somente com anexo conta entre as quatro recentes, aparece na posição cronológica e mantém as etiquetas de autoria e os recibos.

## Testes automatizados

| Nível | Cenários obrigatórios |
| --- | --- |
| Unidade | Normalização dos três webhooks e respectivas legendas ou nomes, MIME e extensão incompatíveis, tamanho no limite e acima, OGG sem codec compatível, URL da Meta vencida, falha de upload e resposta da Meta sem `wamid`. Fixtures e adapters simulados. |
| Integração com Postgres e fila | Migration em banco com mensagens de texto, replay e concorrência no mesmo `wamid`, retomada após falha de persistência, cursor com histórico misto de mais de 25 mensagens, atualização da janela por mídia recebida, tentativa repetida e recibo chegando antes de persistir a resposta da Meta. |
| Rotas do card | Assinatura inválida, owner correto, gestor autorizado, terceiro e outro portal, troca de owner entre seleção e envio, arquivo de outro contato ou tenant, referência expirada, formato ou tamanho inválido, janela fechada e timeout de resultado ambíguo. Verificar ausência de vazamento de URLs e credenciais nas respostas de erro e logs. |
| UI | Quatro recentes e expansão completa, renderização por tipo e com legenda ausente, upload acima de 1 MB pelo transporte escolhido, remoção antes de enviar, clique duplo, erro recuperável e regressão de envio e leitura de texto. |

Executar o typecheck do card, o build do servidor e a suíte Vitest com Postgres em banco separado. Validar o projeto com a CLI da HubSpot antes do deploy de teste. Os testes automatizados usam adapters simulados.

## Validação ponta a ponta e reversão

1. No portal e número de teste existentes, confirmar túnel, assinatura dos webhooks e health do servidor. Usar JPEG, MP3 ou OGG/Opus e PDF fictícios, com um arquivo acima de 1 MB e abaixo dos limites do tipo.
2. Executar seis operações. Do aparelho para o card, enviar foto, áudio e PDF. Do card para o aparelho, responder nos mesmos três formatos. Conferir a prévia ou abertura, o arquivo baixado, a autoria, o histórico após recarregar e o recibo `delivered` para cada envio. Um HTTP 200 confirma que a Meta aceitou a chamada.
3. Repetir com falha simulada, link expirado e janela fechada. Com dois usuários de teste, conferir acesso com o responsável correto, recusa para usuário de fora da carteira e efeito da troca de responsável. Registrar a indisponibilidade de um segundo usuário como cenário pendente se o portal só tiver um usuário ativo.
4. Preservar o build 19 como ponto de retorno do card. Usar migration aditiva e habilitar mídia separadamente no servidor do piloto, incluindo o processamento inbound. Em regressão, desativar mídia e reinstalar o build 19 no portal de teste. Preservar registros e anexos já processados. Atualizar o status com as evidências e o que ainda estiver pendente.
