# CRM no Inbox

O Inbox consulta o contato selecionado e as associações de negócios, leads e
empresas. Em cada leitura e edição, o ZapSpot aplica sua política de contato,
carteira e gestor ao portal configurado para a instância. As chamadas usam o
token OAuth do portal. As permissões individuais da interface HubSpot não são
herdadas, então conceda acesso ao Inbox apenas à equipe autorizada a ver e editar
também os registros associados à própria carteira. Apenas gestores podem
alterar o proprietário do contato ou da empresa.

| Registro | Campos que podem ser editados se o schema permitir |
| --- | --- |
| Contato | Nome, sobrenome, e-mail, ciclo de vida em ordem crescente e proprietário por gestor. O telefone é exibido em leitura para preservar a identidade WhatsApp. |
| Negócio | Nome, pipeline, etapa, valor e fechamento. A moeda é exibida em leitura quando disponível. |
| Lead | Nome, pipeline, etapa e origem, se a propriedade existir e for gravável. A origem padrão é preenchida pela HubSpot e costuma vir em leitura. |
| Empresa | Nome, domínio, telefone e proprietário por gestor. |

As propriedades disponíveis, os rótulos e as opções vêm do portal. O Inbox
omite propriedades ausentes ou ocultas no schema. Se os metadados de owners ou
pipelines estiverem indisponíveis, os campos dependentes ficam em leitura. Em
negócios e leads, a etapa precisa pertencer ao pipeline escolhido. O link de
Leads abre a lista de registros no CRM. A HubSpot gerencia criação, exclusão,
associações e alterações em outros campos.

## Reautorizar o app

Atualize o manifesto do app antes de reautorizar uma instalação existente pelo
assistente de configuração. Além da leitura e escrita de contatos e da leitura
de proprietários, o CRM no Inbox usa leitura e escrita de negócios e empresas.
As permissões `crm.objects.leads.read` e `crm.objects.leads.write` são opcionais
para o OAuth. Autorize-as caso Leads esteja disponível no plano do portal.
Sem acesso à API de Leads, o painel indica indisponibilidade e o histórico e o
envio de mensagens continuam acessíveis. A renovação automática do token usa as
permissões da autorização existente, que devem ser concedidas pelo administrador
na reautorização.

## Salvamento e validação

O formulário envia apenas campos alterados e os valores originais desses
campos. O servidor carrega o registro novamente e recusa um salvamento quando
um desses valores mudou. Recarregue os dados antes de editar de novo. Existe
uma janela entre a leitura e a escrita, pois a API não oferece uma atualização
condicional nesse fluxo.

O preview usa as mesmas rotas e regras com respostas sintéticas em memória.
Ele oferece edição e recarga, associação em páginas e uma falha parcial de Lead.

## Referências HubSpot

- [Contatos e ordem do ciclo de vida](https://developers.hubspot.com/docs/api-reference/latest/crm/objects/contacts/guide)
- [Negócios](https://developers.hubspot.com/docs/api-reference/latest/crm/objects/deals/guide)
- [Empresas](https://developers.hubspot.com/docs/api-reference/latest/crm/objects/companies/guide)
- [Leads](https://developers.hubspot.com/docs/api-reference/latest/crm/objects/leads/guide)
- [Propriedades padrão de Lead](https://knowledge.hubspot.com/properties/hubspots-default-lead-properties)
- [Associações](https://developers.hubspot.com/docs/api-reference/latest/crm/associations/associate-records/guide)
- [Schema de propriedades](https://developers.hubspot.com/docs/api-reference/latest/crm/properties/get-properties)
- [Pipelines e etapas](https://developers.hubspot.com/docs/api-reference/latest/crm/pipelines/guide)
- [Proprietários](https://developers.hubspot.com/docs/api-reference/latest/crm/owners/get-owners)
