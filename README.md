# Handmade Hub

Protótipo mobile-first de marketplace de artesanato com React e Vite no frontend e Express na API. O MVP usa Supabase em nuvem e o desenvolvimento local pode usar SQLite. O catálogo de exemplo abre no Brasil, com peças inspiradas em João Pessoa e no Rio de Janeiro. Também inclui Portugal, México, Estados Unidos e Canadá. Os nomes dos ateliês são fictícios e as imagens foram geradas para a demonstração.

[Histórico de problemas, soluções e validações](docs/EVOLUCAO-MVP.md)

## Rodar localmente

Requer **Node.js 24** e npm. Na raiz do repositório:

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

## Configurar o Supabase para o MVP

1. Crie um projeto no plano Free no Supabase.
2. Copie `.env.example` para `.env.local` e preencha os valores abaixo. Use apenas variáveis de servidor, sem o prefixo `VITE_`.
3. Reinicie o Vite com `npm run dev` ou `npm run preview`.

| Variável | Valor |
| --- | --- |
| `HANDMADE_BACKEND` | `supabase` para o MVP, `sqlite` para desenvolvimento local |
| `SUPABASE_DB_URL` | URL Postgres do menu **Connect**. Use **Session pooler** em redes IPv4 e informe a senha do banco |
| `SUPABASE_URL` | URL do projeto no Supabase |
| `SUPABASE_SECRET_KEY` | Chave de servidor `sb_secret_…` ou chave legada `service_role` |
| `SUPABASE_STORAGE_BUCKET` | Nome do bucket público de fotos. O padrão é `listing-photos` |
| `SUPABASE_AVATAR_BUCKET` | Nome do bucket público de fotos de perfil, criado automaticamente. O padrão é `profile-photos` |

A conexão do Postgres usa `sslmode=verify-full` por padrão. Para os endereços oficiais do Supabase, a API usa o certificado público incluído em `server/certs/`. O parâmetro `sslrootcert` permite indicar outro certificado, se necessário. A API cria o schema privado `handmade` e o bucket público de fotos, se ainda não existirem. O bucket publica somente as fotos do catálogo. A API autentica o vendedor antes de aceitar um upload, guarda a chave do objeto no Postgres e devolve a URL da foto para o catálogo. Acesse o painel do Supabase para administrar e acompanhar as cotas do projeto.

[Conexão Postgres do Supabase](https://supabase.com/docs/guides/database/connecting-to-postgres) · [Chaves de API](https://supabase.com/docs/guides/api/api-keys)

### Catálogo de demonstração

Execute `npm run import:demo` para importar as 14 peças fictícias no banco apontado por `SUPABASE_DB_URL`. O catálogo online e o checkout consultam a tabela `handmade.demo_catalog`. O comando conserva os IDs e pode ser repetido sem substituir edições feitas na tabela. Os anúncios publicados por vendedores continuam em `handmade.listings`. As imagens de demonstração são recursos estáticos do frontend. O Storage recebe as fotos enviadas pelos vendedores.

## Publicar na Vercel

O `vercel.json` publica o build Vite e encaminha `/api/*` para a função Express em `api/marketplace.js`. A função usa o Supabase para persistência.

Em **Settings → Environment Variables**, adicione `SUPABASE_DB_URL`, `SUPABASE_URL` e `SUPABASE_SECRET_KEY` ao ambiente **Production**. Para a URL Postgres, use o endereço do **Session pooler** e remova o parâmetro `sslrootcert` se ele aponta para um arquivo local. Publique de novo após salvar as variáveis.

[Variáveis de ambiente da Vercel](https://vercel.com/docs/environment-variables)

## Contas e Firebase

No desktop, **Minha conta** abre a página de login diretamente. Depois de entrar, a página reúne pedidos, loja e saída da sessão. No celular, **Conta** continua na barra inferior. Os pedidos feitos com conta podem ser acompanhados em qualquer dispositivo. O checkout também aceita visitantes, cujos pedidos ficam acessíveis no navegador usado na compra. Em **Minha conta → Abrir minha loja**, o titular da conta cadastra o nome público, a localização e a história opcional do ateliê. Após revisar e confirmar que vende peças feitas por ele, abre a loja e pode publicar o primeiro anúncio. A origem do ateliê define a moeda inicial de um anúncio. Os dados da loja podem ser editados no painel. Documentos e dados bancários não fazem parte do cadastro do MVP.

Para usar o Firebase Authentication nas novas contas, habilite **E-mail/senha** e **Google** em **Authentication → Método de login**. Em **Configurações do projeto → Geral → Seus aplicativos**, registre um app Web e configure estes valores na API:

| Variável | Campo em `firebaseConfig` |
| --- | --- |
| `FIREBASE_API_KEY` | `apiKey` |
| `FIREBASE_AUTH_DOMAIN` | `authDomain` |
| `FIREBASE_PROJECT_ID` | `projectId` |
| `FIREBASE_APP_ID` | `appId` |

Adicione `handmade-hub-delta.vercel.app` e `localhost` em **Authentication → Configurações → Domínios autorizados**. A opção **Continuar com Google** aparece quando a configuração Web está completa. Na Vercel, adicione as quatro variáveis em **Production** e publique novamente. Sem `FIREBASE_API_KEY`, a API usa a autenticação local do Handmade Hub. As contas já cadastradas com senha local continuam usando essa senha. A entrada com Google só reutiliza contas associadas à mesma identidade do Firebase. Os pedidos e as permissões ficam no banco do Handmade Hub.

[Guia de login com Google](https://firebase.google.com/docs/auth/web/google-signin) · [Firebase Authentication com e-mail e senha](https://firebase.google.com/docs/auth/web/password-auth) · [API REST do Firebase Authentication](https://firebase.google.com/docs/reference/rest/auth)

### Recuperação de senha

Quem entrou com uma senha pode usar **Esqueci minha senha** na tela de entrar. Para contas com senha local, configure `HANDMADE_PUBLIC_URL` com a URL HTTPS do app, `RESEND_API_KEY` com uma chave de envio e `HANDMADE_RESET_FROM` com um remetente de um domínio verificado no Resend. Na Vercel, defina esses valores no ambiente **Production**. O link dessas contas expira em 30 minutos e a redefinição encerra as sessões anteriores da conta.

Para contas Firebase, em um projeto dedicado ao Handmade Hub, abra **Authentication → Templates → Password reset**, selecione **Customize action URL** e aponte para a URL HTTPS do app. O Firebase usa essa URL em todos os modelos do projeto. O Firebase envia o e-mail e valida o código. A conclusão pelo app também encerra as sessões do Handmade Hub. Quem usa uma conta Google pode voltar à tela de entrada e escolher **Continuar com Google**.

[Envio de e-mail pelo Resend](https://resend.com/docs/api-reference/emails/send-email) · [URL de ações por e-mail no Firebase](https://firebase.google.com/docs/auth/custom-email-handler)

## Experimentar o app

- **Comprar:** explore o catálogo, filtre por país e cidade, adicione peças ao carrinho e conclua um pedido com endereço de entrega.
- **Vender:** selecione **Minha conta → Abrir minha loja**, crie uma conta de teste ou faça login e configure a loja. Publique peças à pronta entrega com estoque ou sob encomenda com prazo de produção e personalização opcional. No painel, acompanhe seus próprios pedidos e marque os itens enviados.
- **Idiomas e moedas:** português, inglês e espanhol. A preferência inicial segue o navegador. A moeda de exibição pode ser alterada no cabeçalho e os anúncios mantêm o valor e a moeda originais.

O frete, o pagamento e as taxas de câmbio são simulados. Use credenciais e endereços de teste.

## Estrutura do projeto

| Caminho | Conteúdo |
| --- | --- |
| `src/App.jsx` | Navegação, filtros e estado central |
| `src/Catalog.jsx` | Exploração e favoritos |
| `src/Commerce.jsx` | Carrinho, checkout e pedidos do comprador |
| `src/Dialogs.jsx` | Detalhes, localização, filtros e anúncio |
| `src/AccountPage.jsx` e `src/AccountLogin.jsx` | Área da conta no desktop e formulário de acesso |
| `src/SellerDashboard.jsx` | Anúncios e pedidos do vendedor |
| `src/catalog.js`, `src/i18n.js` e `src/styles.css` | Catálogo de exemplo, traduções e layout |
| `server/api.js`, `server/accounts.js` e `server/orders.js` | Autenticação, anúncios, pedidos e estoque |
| `server/database.js` e `server/images.js` | Postgres, SQLite e armazenamento das fotos |
| `public/` | Imagens do catálogo fictício |
| `AGENTS.md` | Orientações de manutenção e verificação |

## Dados locais

No modo SQLite, o servidor cria `server/data/handmade.sqlite` no primeiro uso. Defina `HANDMADE_DB_PATH` para usar um banco local separado, por exemplo em um teste. O SQLite e o Supabase são ambientes independentes. A troca de backend abre o catálogo e as contas gravadas no ambiente escolhido. Preferências, favoritos, carrinho e acesso aos pedidos de visitante são salvos no navegador. Bancos locais e arquivos com credenciais ficam fora do Git.
