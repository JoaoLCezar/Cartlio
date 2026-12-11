# Cartlio

Projeto em adaptação para a estrutura mestre Quadrics. O nome comercial final ainda está em definição.

## Executar localmente

1. Instale as dependências com `npm ci`.
2. Inicie o Supabase local com `npm run db:start` e aplique as migrações com `npx supabase migration up --local`.
3. Crie `.env.local` a partir de `.env.example` e configure a URL e a chave pública informadas por `npx supabase status`.
4. Inicie o site com `npm run dev` e abra `http://localhost:3000`.

Se o navegador informar que recusou a conexão, confira se `npm run dev` continua em execução. Sem o Supabase local ativo, a página inicial ainda abre, mas login, painel, uploads e workers não conseguem acessar os serviços. Consulte [configuração local e autenticação](docs/02-autenticacao-workspaces.md) para os detalhes.

Para revisar apenas as telas sem iniciar os workers locais, use `npm run dev:web`. Esse modo não substitui o Supabase para testar login ou fluxos com dados.

Documentação de desenvolvimento:

- [Roteiro de adaptação do Quadrics](docs/14-adaptacao-quadrics.md)
- [Contas, autenticação e configuração local](docs/02-autenticacao-workspaces.md)
- [Clientes e galerias](docs/03-clientes-galerias.md)
- [Envio e armazenamento privado de fotos](docs/04-envio-de-fotos.md)
- [Confiabilidade e caminho para um piloto comercial](docs/05-confiabilidade-e-roadmap.md)
- [Critérios de backup e recuperação](docs/11-backup-recuperacao.md)
- [Auditoria local do Storage](docs/12-auditoria-storage.md)
- [Infraestrutura, confiabilidade e segurança](docs/13-infraestrutura-seguranca.md)
- [Uploads recuperáveis e cota de armazenamento](docs/06-uploads-cotas.md)
- [Processamento privado de imagens](docs/07-processamento-imagens.md)
- [Compartilhamento controlado de galerias](docs/08-compartilhamento-galerias.md)
- [Seleção de fotos pelo cliente](docs/09-selecao-fotos.md)
- [Downloads autorizados](docs/10-downloads-autorizados.md)

