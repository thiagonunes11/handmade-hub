# AGENTS.md

## Projeto

Handmade Hub é um protótipo mobile-first de marketplace de artesanato. O frontend usa React e Vite. A API local usa Express e o SQLite do Node.js. A pasta que contém este arquivo é a raiz do projeto.

## Comandos

- Use Node.js 24 ou superior e instale com `npm ci`.
- Rode `npm run dev` para iniciar o frontend e a API na mesma origem.
- Rode `npm run build` antes de concluir alterações. Use `npm run preview` para testar o build com a API local.
- Para conferir o layout de celular no desktop, acrescente `?view=mobile` ao endereço do app.

## Onde alterar

- `src/App.jsx` reúne navegação, sessão, catálogo e preferências.
- `src/Dialogs.jsx`, `src/Commerce.jsx` e `src/SellerDashboard.jsx` concentram os fluxos de anúncio, compra e envio.
- `src/catalog.js` contém países, cidades, moedas e os produtos de demonstração. `src/i18n.js` contém traduções. Ao mudar textos da interface, confira português, inglês e espanhol.
- `server/api.js` autentica vendedores e valida anúncios. `server/orders.js` valida e grava pedidos, atualiza a disponibilidade e registra envios.

## Regras dos fluxos

- O comprador pode navegar e comprar como visitante. Publicar, consultar os próprios pedidos de venda e marcar envio exigem sessão de vendedor. Verifique a autorização na API.
- Pronta entrega baixa estoque quando o pedido é confirmado. Sob encomenda exige prazo em dias úteis. A taxa de personalização entra no preço por unidade quando o comprador seleciona essa opção.
- Calcule preços, frete e estoque no servidor. Preserve a moeda original do anúncio. Frete, pagamento e câmbio são demonstrativos.
- Preserve a identificação dos anúncios existentes e mantenha mudanças no SQLite compatíveis com os dados locais.
- Use um banco isolado definido em `HANDMADE_DB_PATH` para testes que criam contas ou pedidos. Preserve o banco de uso local e mantenha dados e credenciais fora do Git.

## Verificação

Além do build, teste no navegador o percurso afetado. Para alterações de comércio, confira login do vendedor, publicação, carrinho, pedido e atualização de estoque ou envio. Para alterações de interface, confira uma largura de celular, uma de desktop e os três idiomas.
