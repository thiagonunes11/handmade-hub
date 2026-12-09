# Evolução do MVP do Handmade Hub

## Estado atual

O app é publicado na Vercel e usa Supabase para dados e fotos. O commit `37b5377` registra a ativação do Firebase em produção. Esta atualização reúne a página de conta do desktop, o ajuste visual do botão Google e o histórico do MVP. [App público](https://handmade-hub-delta.vercel.app) · [Commit da ativação do Firebase](https://github.com/thiagonunes11/handmade-hub/commit/37b53774f2c663b5689888a41f30aee9cdcc64fb)

O [README](../README.md) reúne a configuração e os comandos de execução. Os registros abaixo explicam as decisões, os problemas encontrados e as correções que podem ser verificadas no projeto.

## Interface, catálogo e localização

| Problema ou necessidade | Solução aplicada |
| --- | --- |
| Botões mal distribuídos no celular | O cabeçalho ganhou linhas de marca e controles de localização. A navegação inferior concentra Explorar, Salvos, Carrinho e Conta. |
| Botão de prévia mobile visível na interface | O botão saiu. A simulação de 390 px continua disponível em `?view=mobile` para desenvolvimento. |
| Idioma inicial fixo | A interface detecta o idioma preferido do navegador e permite escolher português, inglês ou espanhol. A seleção manual é persistida. |
| Localização por bairro e exemplos com pouca identidade regional | A busca passou a usar país e cidade. As imagens e peças de exemplo representam mercados do Brasil, de Portugal, do México, dos Estados Unidos e do Canadá. No Brasil, o catálogo de demonstração contempla João Pessoa e Rio de Janeiro. |
| Preços difíceis de comparar entre mercados | O seletor muda a moeda de exibição no catálogo, no carrinho e no checkout. O pedido é registrado na moeda original. O câmbio exibido usa taxas de demonstração. |

## Compra, conta e loja

| Problema ou necessidade | Solução aplicada |
| --- | --- |
| A reserva não representava uma compra de e-commerce | O fluxo passou para carrinho, endereço de entrega, totais e confirmação do pedido. O servidor valida disponibilidade e preço. |
| Produtos prontos e sob encomenda precisavam de regras próprias | Pronta entrega tem estoque e baixa na confirmação. Sob encomenda tem prazo em dias úteis e personalização opcional com taxa por peça. |
| A troca de perfil na interface permitia confundir comprador e vendedor | O comprador pode navegar e comprar como visitante. Publicar, consultar vendas e marcar envio exigem permissão verificada pela API. |
| Compradores só viam os pedidos guardados no próprio navegador | Compras feitas com sessão são associadas à conta e aparecem em outros dispositivos após o login. Pedidos de visitante continuam acessíveis com a referência guardada naquele navegador. |
| O fluxo de vendedor terminava em uma simples ativação | A abertura da loja pede nome público, país, cidade, história opcional e a confirmação de que as peças são feitas pela pessoa. Após abrir a loja, o vendedor pode publicar o primeiro anúncio. O servidor bloqueia nomes duplicados e o painel permite editar a loja. |
| Quem chega para vender precisa de um caminho direto | O catálogo oferece o botão **Vender**. Em Minha conta, o titular encontra **Abrir minha loja** ou **Painel do vendedor** de acordo com a permissão da conta. |
| No desktop, Minha conta abria um menu antes de oferecer login | O cabeçalho abre `?view=account`. Visitantes veem o formulário na própria página. Depois do login, a página apresenta pedidos, loja e saída. No celular, o botão Conta continua abrindo o menu existente. |
| O botão de Google parecia uma ação genérica do aplicativo | O login recebeu fundo branco, contorno cinza e o ícone oficial do Google. O mesmo botão é usado na página de conta e nos diálogos de autenticação. |
| Sessões, pedidos e cadastro precisavam usar a identidade do Firebase | Contas novas usam Firebase quando configurado. A API converte uma identidade Firebase validada em sessão do app e conserva as contas existentes com senha local. Supabase continua responsável por lojas e pedidos. |
| O domínio da Vercel ainda não estava autorizado no Firebase | O domínio público da Vercel foi incluído na lista de domínios autorizados do Firebase. A abertura da tela real do Google foi verificada no site publicado. |

## Piloto em João Pessoa

- O painel edita título, preço na moeda original, categoria, descrição e, em peças sob encomenda, prazo e taxa de personalização. A reposição define o estoque disponível somando as unidades já vendidas ao novo saldo desejado, na mesma transação e com o mesmo lock usado pelo checkout. A pausa conserva o anúncio no painel e o retira do catálogo e da compra até a reativação.
- A retirada combinada é habilitada por anúncio de João Pessoa, com instruções breves. O checkout oferece a opção quando todos os itens permitem retirada. Nesse caso, coleta nome e telefone, calcula frete zero no servidor e conserva as instruções de cada peça no pedido. A conclusão de cada retirada é registrada pelo vendedor responsável e aparece no histórico do comprador.
- A API exige sessão e propriedade para alterar anúncios e pedidos recebidos. A verificação de origem cobre `POST`, `PATCH`, `PUT` e `DELETE`. Os novos campos usam os dados existentes, com anúncios legados ativos e sem retirada e pedidos legados tratados como entrega.

## Feedback de Diana

- Entrar ou criar conta abre o catálogo quando a ação parte de Minha conta. O atalho **Vender** leva à abertura da loja em uma tela ou ao painel de quem já vende. O formulário de anúncio concentra foto, título, descrição, preço e disponibilidade, com estoque inicial de uma unidade para pronta entrega.
- O detalhe da peça ganhou ações de salvar e compartilhar. Compradores podem seguir ateliês e ver publicações recentes em **Ateliês que sigo**, em uma página independente da busca. A caixa de mensagens recebe conversas do ateliê e da peça, propostas de preço e pedidos de personalização. Propostas aceitas ficam registradas na conversa.
- Carrinho e checkout exibem a moeda selecionada, com os valores originais indicados. O painel do vendedor exibe seguidores, visualizações e favoritos de contas. O modo férias mantém a vitrine pública e suspende novas compras de toda a loja.
- A confirmação de recebimento pelo comprador credita o valor de cada peça uma vez na carteira demonstrativa do vendedor. Compras de visitante usam o comprovante guardado no navegador. Valores da carteira ficam agrupados pela moeda original.
- **Esqueci minha senha** está disponível na tela de entrada para senhas locais e Firebase. O [README](../README.md#recuperação-de-senha) descreve a configuração de e-mail e dos links de redefinição em produção.
- A verificação local usa SQLite isolado. No Chromium, os novos fluxos de mensagens, recuperação de senha e moeda de exibição foram conferidos em português, inglês e espanhol, em tamanhos de celular e desktop. A recuperação usou entrega de e-mail simulada.
- Durante o login, a validação remota do Firebase permite que o catálogo continue respondendo. Se uma redefinição concluir enquanto a validação aguarda, a API recusa a sessão iniciada com a senha anterior. O teste de navegador também abre o detalhe e adiciona a peça ao carrinho com a geração de UUIDs indisponível.
- A API encerra as sessões do Handmade Hub antes de confirmar a nova senha no Firebase. Uma falha após a confirmação mantém essas sessões encerradas. Novos logins voltam a ser aceitos quando a operação termina ou o bloqueio expira. No Chromium, reabrir uma conversa preservou o identificador do reenvio e conciliou o histórico com uma resposta atrasada. A troca de conta no mesmo navegador carregou os favoritos da conta ativa.

## Infraestrutura e publicação

| Problema ou necessidade | Solução aplicada |
| --- | --- |
| O primeiro protótipo precisava de um projeto fácil de manter e publicar | A base foi organizada em React, Vite e Express. O projeto local ficou em `D:/Handmade-Hub/react-app`. O GitHub usa a branch `main` e tem um [AGENTS.md](../AGENTS.md) para manutenção. |
| A versão online mostrava o catálogo fictício a partir do código | As 14 peças foram importadas em `handmade.demo_catalog`, preservando IDs, preços e traduções. O catálogo e o checkout hospedados leem esses registros. |
| SQLite local não compartilhava dados com a versão online | O MVP usa Supabase Postgres e Storage. SQLite permanece disponível para testes locais isolados. O schema de contas, lojas e pedidos é privado. O bucket público serve fotos do catálogo. |
| A conexão ao Postgres exigia configuração compatível com IPv4 e TLS | A conexão hospedada usa o Session pooler, validação `verify-full` e um certificado público incluído no projeto. Os valores de conexão ficam fora do Git. |
| A hospedagem inicial servia a página, mas retornava 404 para a API | A Vercel serve o build do Vite e encaminha `/api/*` à função Express. Frontend e API compartilham a origem. O cookie de sessão é seguro sob HTTPS. |
| O comando local da Vercel esbarrou em permissões de symlink no Windows | O deploy foi feito pela integração da Vercel com o GitHub. O build remoto e as rotas públicas foram validados. |
| Houve relatos de `hook failed` e pedido para desligar uma checagem do Claude Code | É um assunto da configuração local da ferramenta. O histórico deste repositório não permite confirmar que o hook foi desabilitado. |

## Validação e limites do MVP

- A página pública do ateliê mostra a média e a quantidade de avaliações ao lado do nome. No navegador, a primeira avaliação aumentou a contagem em outra sessão aberta e a edição manteve o total. Visitantes podem ler os comentários e cada conta pode publicar e editar uma avaliação em incrementos de meia estrela. Na prévia SQLite, três contas de demonstração avaliaram a Trama Carioca com 4, 4,5 e 5 estrelas. A média de 4,5 e os três comentários foram conferidos em 390 e 1440 px nos três idiomas. O cadastro, a edição e a leitura em outra sessão foram exercitados em um banco de teste separado.

- Na prévia local, uma peça esgotada saiu de Explorar e permaneceu no ateliê e em Salvos com o aviso de estoque e sem o botão de compra. O detalhe aberto no ateliê omitiu o link de volta à própria loja. A compra de outra peça disponível foi verificada até a adição ao carrinho. Os percursos passaram em 390 e 1440 px nos três idiomas.

- A página do ateliê mostra estados separados para carregamento, erro e vitrine vazia. O botão de nova tentativa atualiza as peças sem recarregar o perfil. O modal de avaliações atualiza os comentários em outra sessão sem perder o rascunho, e o link **Ver ateliê** leva o foco do teclado ao título.

- Os links de ateliê e a vitrine usam um identificador público aleatório (`shop-<handle>`) em vez do ID da conta, inclusive para anúncios anteriores à abertura formal da loja. Vendedores antigos recebem o identificador ao iniciar a API, e o link antigo com o ID da conta continua abrindo o ateliê e troca o endereço pelo link público. O perfil e as avaliações continuam acessíveis quando todos os anúncios estão pausados. A navegação interna preserva busca, cidade, categoria e filtros ao voltar ao catálogo.

- O link **Ver ateliê** abre uma página compartilhável com o perfil e as peças públicas da loja. Na prévia local com SQLite isolado, foram concluídos seis pedidos de visitante no Chromium, em 1440 e 390 px, em português, inglês e espanhol. Também foram conferidos histórico, recarga, chave inválida, perfil renomeado, separação de loja e artesão demo homônimos, prazo de produção, anúncios pausados, estoque esgotado e bloqueios de compra de peças próprias e legadas.

- Os fluxos de compra com conta e como visitante, histórico em outra sessão, privacidade dos pedidos, abertura de loja, primeiro anúncio, estoque e envio foram exercitados no navegador com bancos isolados.
- A página de conta do desktop foi exercitada em português, inglês e espanhol. O teste percorreu cadastro, pedidos, acesso à abertura de loja, saída, atualização da página e histórico do navegador. O botão Conta no celular manteve o fluxo existente.
- O build e a prévia local do piloto foram executados com Node.js 24 e SQLite isolado. No navegador, foram verificados o login do vendedor, a publicação, a edição após recarregar, o estoque `1 → 0 → 3 → 1`, a pausa e a reativação, a retirada de visitante em 390 px, a conclusão no painel e o envio tradicional. O painel e a edição foram conferidos em português, inglês e espanhol. As chamadas à API verificaram pedidos de conta, rejeição de retirada em item inelegível, preservação das instruções já registradas, prazo e taxa de personalização, propriedade do anúncio e bloqueio de origem cruzada nos quatro métodos de escrita.
- Na verificação independente do piloto, o mesmo roteiro HTTP passou em SQLite isolado e PostgreSQL nativo local, pelo adaptador `HANDMADE_BACKEND=supabase` com Storage simulado em loopback. Registros legados inseridos nos dois bancos conservaram o saldo de estoque, a consulta do pedido e o fluxo de envio. Duas compras simultâneas da última unidade retornaram `201` e `409`, e uma edição simultânea preservou a baixa. O roteiro confirmou também a persistência do prazo e da taxa de personalização editados.
- A prévia do Vite foi testada de forma independente no Edge em desktop de 1440 px e no iframe de 390 px de `?view=mobile`. A cobertura em português, inglês e espanhol incluiu painel, edição, pausa, reativação, checkout e status da retirada. O roteiro confirmou frete zero e checkout sem rua ou CEP em retirada, rejeição de itens inelegíveis, recuperação de pedidos de visitante e de conta, conclusão pelo vendedor e entrega tradicional com frete simulado. Essa validação do piloto foi local.
- Em produção, foram verificados o frontend, o catálogo conectado ao Supabase, a proteção de pedidos e a entrada de login com Firebase. A verificação do Google foi até a tela de seleção da conta. A autorização com uma conta Google real fica pendente de um teste de ponta a ponta com um usuário de teste.
- Pagamento, frete e conversão cambial são simulados. O cadastro de loja dispensa documentos e dados bancários. A publicação de anúncios e os pedidos do MVP não envolvem cobranças reais.

## Revisão da página de ateliê

- Fechar e reabrir as avaliações durante o envio preserva a nota e o comentário. O formulário bloqueia outro envio até receber a resposta. Após um erro, o comprador pode corrigir ou reenviar a avaliação. Uma resposta atrasada de outro ateliê não altera o formulário atual.
- Se o envio termina com as avaliações fechadas e a mesma conta edita a avaliação em outra sessão, a reabertura carrega a versão atual. No Chromium com SQLite isolado, os campos mostraram a nota 5 e o comentário da outra sessão, e um novo salvamento que alterou só o comentário manteve a nota 5 na API. Uma falha exibida com o formulário aberto continua disponível após fechar e reabrir, e o reenvio grava a avaliação.
- A gravação da avaliação envia a versão que o comprador editou. Se a mesma conta salvou outra versão nesse intervalo, a API responde com conflito e nada é sobrescrito. O formulário mantém o rascunho, a lista mostra a versão atual e um aviso pede um novo salvamento para substituí-la. No Chromium com SQLite isolado, um rascunho retido após falha não substituiu a nota 5 salva em outra sessão no primeiro reenvio, e o segundo salvamento gravou o rascunho de propósito.

- Com a avaliação aberta, três falhas consecutivas na atualização do perfil preservam o comentário e a nota selecionada.
- No Chromium com SQLite isolado, a navegação de volta a outro ateliê durante uma consulta atrasada preservou o título, a avaliação e o formulário do ateliê de destino.
- Na primeira visita, perfil e peças fazem até duas novas tentativas para falhas temporárias. Se ainda faltar conteúdo, “Tentar novamente” recupera os dados pendentes. O botão também aparece quando o 503 do perfil vem sem corpo nem texto de status. Um perfil inexistente exibe o aviso imediatamente.
- Anúncios antigos salvos no navegador abrem o ateliê local por um botão. Anúncios do catálogo público continuam oferecendo um link compartilhável.
- Avaliar exige nome e sobrenome no perfil da conta, e a avaliação aparece com esse nome e a foto do perfil. Cada conta tem uma avaliação por ateliê, editada pelo lápis ao lado dela. O lápis grava sobre a versão mostrada na lista, então editar depois de outra sessão salvar não gera conflito falso. Para a demonstração, contas com avaliações anteriores ao perfil recebem ao iniciar a API um perfil com o nome informado na avaliação mais recente, e essas avaliações passam a funcionar como as novas. Avaliações da mesma conta publicadas com outro nome mantêm esse nome e não mostram a foto. Renomear o perfil atualiza só as avaliações marcadas para seguir o perfil (`follows_profile`). Avaliações novas ou editadas seguem o perfil. Ao iniciar a API, uma avaliação antiga segue o perfil apenas se foi assinada com o nome dele naquele momento. A comparação ignora espaços repetidos. Um pseudônimo antigo mantém o nome, mesmo que o perfil passe a usá-lo depois.
- Fotos de perfil e de ateliê ficam no bucket `profile-photos`, com nome aleatório. Uma foto enviada para um perfil ou uma loja que não chega a ser gravada é apagada, e falhas ao apagar fotos ficam no log da API.
- Só um login ou uma saída na própria aba e a consulta de sessão mais recente definem a conta na tela. Uma saída ou troca de conta em outra aba prevalece sobre respostas pendentes da sessão anterior, inclusive quando um salvamento do perfil termina antes da consulta. Uma consulta antiga não substitui uma mais nova. Se a resposta de um salvamento do perfil ou da loja vier de outra conta, a tela não a aplica, consulta a sessão de novo e avisa que a conta mudou em outra aba. Com o `409 account_changed` descrito abaixo, a API recusa esses salvamentos antes de gravar. No Chromium com SQLite isolado, os testes cobriram as duas ordens de chegada das consultas de sessão.
- Os formulários de perfil, loja, anúncio, pausa, envio e avaliação mandam o cabeçalho `X-Account-Id` com a conta mostrada quando foram abertos. Se o cookie já pertence a outra conta, a API responde `409 account_changed` e não grava nada. A tela mostra o aviso de que a conta mudou em outra aba. Testes unitários cobrem perfil, loja e avaliação. Um teste no Chromium usa duas abas para conferir que o perfil da outra conta fica intacto.
- Os formulários de loja e de publicação guardam a conta que os abriu e fecham quando a tela reconhece outra conta. Se um envio chegar antes de o diálogo fechar, o servidor confere o titular original e devolve `409 account_changed` em caso de troca. Os testes de navegador cobrem a troca detectada ao voltar à aba e o envio recusado antes da atualização da sessão, com a loja e os anúncios da outra conta intactos.
- Limitação conhecida: duas sessões da mesma conta editando o perfil ao mesmo tempo não são detectadas, e a última gravação prevalece.

## Referências de produto

- O cadastro do Handmade Hub segue a abertura de ateliê do Etsy como referência, com registro de loja e primeiro anúncio. Os guias do Mercado Livre e da Amazon ajudaram a identificar quais etapas pertencem a uma operação comercial real. [Etsy](https://help.etsy.com/hc/en-us/articles/115015672808-How-to-Open-an-Etsy-Shop) · [Mercado Livre](https://vendedores.mercadolivre.com.br/nota/como-validar-passo-a-passo-a-identidade-da-sua-empresa?guideKeyId=GE70&moduleKeyId=MO332) · [Amazon](https://venda.amazon.com.br/guia-cadastro-vendedor-amazon)
- O botão segue a opção clara das diretrizes de identidade do Google. [Diretrizes de marca do Google](https://developers.google.com/identity/branding-guidelines)
- A página dedicada de login e o acesso à área da conta após autenticação têm como referência o fluxo do eBay. [Entrada do eBay](https://signin.ebay.com/signin/) · [Área My eBay](https://www.ebay.com/help/account/using-ebay/using-ebay?id=5185)
