# Controle de Produção na nuvem

Versão com contas próprias e banco de dados persistente Cloudflare D1. Os arquivos do sistema local, na pasta superior, continuam preservados.

## Primeiro acesso

O responsável recebe um link exclusivo de configuração. Nesse link, escolhe nome, login e senha (até 8 caracteres) para o primeiro administrador. O link só funciona enquanto não existir nenhum usuário. A produção anterior, transferida pelo procedimento de importação autenticado, fica nessa primeira conta.

Depois, use **Usuários** para cadastrar técnicos ou outros administradores. Usuários comuns só acessam a própria produção. Administradores podem consultar a produção de qualquer conta e o relatório consolidado de todos, e não possuem a função de cadastrar ou editar O.S. O cadastro e a edição ficam disponíveis apenas às contas comuns. Produções anteriormente vinculadas a administradores continuam preservadas para consulta nos relatórios. É possível redefinir senhas, mudar perfis e desativar acessos sem apagar a produção.

Novas senhas, inclusive redefinições e trocas, aceitam de 1 a 8 caracteres. Senhas anteriores mais longas continuam válidas no login e como senha atual até serem trocadas pelo responsável.

As senhas são armazenadas com PBKDF2, salt aleatório e comparação sem interrupção antecipada. Abrir o endereço principal sempre leva ao login. A sessão requer um cookie HttpOnly e uma chave guardada somente na sessão da aba, enviada no cabeçalho `X-Production-Session`; o cookie sozinho não permite recuperar acesso. O cookie não é persistente e a sessão tem duração máxima de 12 horas no servidor, com Secure em HTTPS e SameSite=Strict. A navegação interna usa `/painel.html` e mantém a autenticação. Visitar a tela de login apaga a chave da aba e sempre exige as credenciais novamente. Alterar senha, perfil ou situação encerra as sessões afetadas. As APIs verificam autenticação, perfil, propriedade dos registros e origem das gravações.

Cada conta tem sua linha em `user_data`. As gravações usam revisão para impedir que uma aba sobrescreva silenciosamente alterações de outro dispositivo. Rascunhos não enviados ficam separados por conta no navegador. A nuvem é a fonte oficial dos registros; dados de outras contas nunca são usados como alternativa em caso de falha.

Use **Salvar PDF** para baixar a ficha pelo diálogo de impressão do navegador. A rotina antiga de gerar PDF usando um navegador instalado no Windows foi substituída na versão em nuvem.

## Desenvolvimento local

Requer Node.js 22.13 ou superior, com `node:sqlite` disponível. Não requer instalar dependências.

```powershell
$env:BOOTSTRAP_TOKEN = 'defina-um-token-aleatorio-exclusivo-para-desenvolvimento'
npm run dev
```

Abra `http://127.0.0.1:3850/login.html#setup=TOKEN_DE_DESENVOLVIMENTO`. Dados locais ficam em `.local/production.sqlite`, ignorada pelo Git. Tokens de desenvolvimento não devem ser reutilizados em produção.

```powershell
npm test
npm run build
```

`public/` contém as telas; `worker/api.mjs`, as regras e permissões; `worker/router.mjs`, as rotas; `scripts/build.mjs`, o empacotamento em um Worker ESM. A migração versionada fica em `drizzle/`. O manifesto `.openai/hosting.json` declara o projeto Sites e a ligação D1 `DB`.

Configure `BOOTSTRAP_TOKEN` como segredo de ambiente no provedor. Nunca adicione senhas, tokens, arquivos de produção, banco local ou backups ao repositório. Após o cadastro inicial, as rotas de configuração e importação inicial são bloqueadas automaticamente.

Os testes cobrem migração inicial, criação simultânea do primeiro administrador, isolamento de contas, relatórios consolidados, duplicidade de O.S entre técnicos, permissões administrativas, versões concorrentes, exclusões, troca de senha, revogação de sessões e limite de tentativas de login.
