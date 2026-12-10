# AGENTS.md

## Projeto

Handmade Hub é um protótipo mobile-first de marketplace de artesanato. O frontend usa React e Vite. A API usa Express. O MVP usa Supabase Postgres e Storage; o desenvolvimento e os testes usam o Supabase local, e o SQLite fica como opção para quem não o tem. A pasta que contém este arquivo é a raiz do projeto.

## Comandos

- Use Node.js 24 e instale com `npm ci`.
- Rode `npm run dev` para iniciar o frontend e a API na mesma origem. Use `.env.example` como referência para a configuração Supabase.
- Rode `npm run build` antes de concluir alterações. Use `npm run preview` para testar o build com a API local.
- Para conferir o layout de celular no desktop, acrescente `?view=mobile` ao endereço do app.

## Onde alterar

- `src/App.jsx` reúne navegação, sessão, catálogo e preferências. `src/AccountPage.jsx` abre direto no desktop. `src/AccountLogin.jsx` compartilha o formulário de entrada com os diálogos.
- `src/Dialogs.jsx`, `src/Commerce.jsx` e `src/SellerDashboard.jsx` concentram os fluxos de anúncio, compra e envio.
- `src/catalog.js` contém países, cidades, moedas e os dados originais do catálogo de demonstração. `npm run import:demo` importa as peças para `handmade.demo_catalog`, usado pelo catálogo e pelo checkout hospedados. `src/i18n.js` contém traduções. Ao mudar textos da interface, confira português, inglês e espanhol.
- `vercel.json` serve o frontend na Vercel e encaminha `/api/*` à função em `api/marketplace.js`. Configure os segredos do Supabase no ambiente Production.
- `server/accounts.js` gerencia sessões, autenticação e perfil de vendedor. `server/api.js` valida anúncios. `server/orders.js` valida e grava pedidos, atualiza a disponibilidade e registra envios.
- `server/database.js` mantém o schema privado no Postgres e o equivalente no SQLite. `server/images.js` envia fotos para o Storage. Mantenha as chaves do Supabase no servidor.

## Regras dos fluxos

- O comprador pode navegar e comprar como visitante. Pedidos de conta são consultados pelo titular autenticado. Pedidos de visitante continuam acessíveis pelo comprovante salvo no navegador. Novas contas ganham permissão de venda ao concluir a abertura da loja. Publicar, consultar os próprios pedidos de venda e marcar envio exigem sessão de vendedor. Verifique a autorização na API.
- Pronta entrega baixa estoque quando o pedido é confirmado. Sob encomenda exige prazo em dias úteis. A taxa de personalização entra no preço por unidade quando o comprador seleciona essa opção.
- Calcule preços, frete e estoque no servidor. Preserve a moeda original do anúncio. Frete, pagamento e câmbio são demonstrativos.
- Preserve a identificação dos anúncios e a compatibilidade com os dados existentes nos dois backends. Mantenha a venda e a baixa de estoque na mesma transação.
- Use o Supabase local descartável do repositório para testes que criam contas ou pedidos. Siga as instruções em [supabase-ci/README.md](supabase-ci/README.md) e mantenha dados e credenciais fora do Git.

## Verificação

O [histórico do MVP](docs/EVOLUCAO-MVP.md) registra correções, decisões e o que foi validado em produção. Atualize esse histórico quando uma alteração resolver um problema registrado ou mudar o estado de uma verificação.

Além do build, teste no navegador o percurso afetado. Para alterações de comércio, confira login do vendedor, publicação, carrinho, pedido e atualização de estoque ou envio. Para alterações de interface, confira uma largura de celular, uma de desktop e os três idiomas.
