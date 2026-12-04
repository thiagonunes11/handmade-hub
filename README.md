# Handmade Hub

Protótipo mobile-first de marketplace de artesanato com React, Vite, Express e SQLite. O catálogo de exemplo abre no Brasil, com peças inspiradas em João Pessoa e no Rio de Janeiro. Também inclui Portugal, México, Estados Unidos e Canadá. Os nomes dos ateliês são fictícios e as imagens foram geradas para a demonstração.

## Rodar localmente

Requer **Node.js 24 ou superior** e npm. Na raiz do repositório:

```sh
npm ci
npm run dev
```

Abra o endereço exibido pelo Vite. O frontend e a API local são iniciados juntos, na mesma origem. Acrescente `?view=mobile` ao endereço para testar o layout de 390 px no desktop.

```sh
npm run build
npm run preview
```

`npm run build` gera o frontend em `dist/`. `npm run preview` serve o build com a API local. Para disponibilizar login e checkout em um ambiente hospedado, o frontend precisa de uma API e de um banco persistente.

## Experimentar o app

- **Comprar:** explore o catálogo, filtre por país e cidade, adicione peças ao carrinho e conclua um pedido com endereço de entrega.
- **Vender:** selecione **Vender** e crie uma conta de teste ou faça login. Publique peças à pronta entrega com estoque ou sob encomenda com prazo de produção e personalização opcional. No painel, acompanhe seus próprios pedidos e marque os itens enviados.
- **Idiomas e moedas:** português, inglês e espanhol. A preferência inicial segue o navegador. A moeda de exibição pode ser alterada no cabeçalho e os anúncios mantêm o valor e a moeda originais.

O frete, o pagamento e as taxas de câmbio são simulados. Use credenciais e endereços de teste.

## Estrutura do projeto

| Caminho | Conteúdo |
| --- | --- |
| `src/App.jsx` | Navegação, filtros e estado central |
| `src/Catalog.jsx` | Exploração e favoritos |
| `src/Commerce.jsx` | Carrinho, checkout e pedidos do comprador |
| `src/Dialogs.jsx` | Detalhes, localização, filtros e anúncio |
| `src/SellerLogin.jsx` e `src/SellerDashboard.jsx` | Login, anúncios e pedidos do vendedor |
| `src/catalog.js`, `src/i18n.js` e `src/styles.css` | Catálogo de exemplo, traduções e layout |
| `server/api.js` e `server/orders.js` | Autenticação, anúncios, pedidos e estoque |
| `public/` | Imagens do catálogo fictício |
| `AGENTS.md` | Orientações de manutenção e verificação |

## Dados locais

O servidor cria `server/data/handmade.sqlite` no primeiro uso. O banco guarda contas, anúncios e pedidos e fica fora do Git. Defina `HANDMADE_DB_PATH` para usar um banco separado, por exemplo em um teste. Preferências, favoritos, carrinho e acesso aos pedidos de visitante são salvos no navegador.
