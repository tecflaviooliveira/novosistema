# Controle de Produção na nuvem

Versão com contas próprias e banco de dados persistente Cloudflare D1. Os arquivos do sistema local, na pasta superior, continuam preservados.

## Primeiro acesso

O responsável recebe um link exclusivo de configuração. Nesse link, escolhe nome, login e senha (até 8 caracteres) para o primeiro administrador. O link só funciona enquanto não existir nenhum técnico. A produção anterior, transferida pelo procedimento de importação autenticado, fica nessa primeira conta.

Depois, use **Cadastros** no menu superior para cadastrar técnicos ou outros administradores. Técnicos comuns só acessam a própria produção. Administradores podem consultar a produção de qualquer conta e o relatório consolidado de todos, e não possuem a função de cadastrar ou editar O.S. O cadastro e a edição ficam disponíveis apenas às contas comuns. Produções anteriormente vinculadas a administradores continuam preservadas para consulta nos relatórios. É possível redefinir senhas, mudar perfis e desativar acessos sem apagar a produção.

Novas senhas, inclusive redefinições e trocas, aceitam de 1 a 8 caracteres. Senhas anteriores mais longas continuam válidas no login e como senha atual até serem trocadas pelo responsável.

As senhas são armazenadas com PBKDF2, salt aleatório e comparação sem interrupção antecipada. Abrir o endereço principal sempre leva ao login. A sessão requer um cookie HttpOnly e uma chave guardada somente na sessão da aba, enviada no cabeçalho `X-Production-Session`; o cookie sozinho não permite recuperar acesso. O cookie não é persistente e a sessão tem duração máxima de 12 horas no servidor, com Secure em HTTPS e SameSite=Strict. A navegação interna usa `/painel.html` e mantém a autenticação. Visitar a tela de login apaga a chave da aba e sempre exige as credenciais novamente. Alterar senha, perfil ou situação encerra as sessões afetadas. As APIs verificam autenticação, perfil, propriedade dos registros e origem das gravações.

Cada conta tem sua linha em `user_data`. As gravações usam revisão para impedir que uma aba sobrescreva silenciosamente alterações de outro dispositivo. Rascunhos não enviados ficam separados por conta no navegador. A nuvem é a fonte oficial dos registros; dados de outras contas nunca são usados como alternativa em caso de falha.

Use **Salvar PDF** para baixar a ficha pelo diálogo de impressão do navegador. A rotina antiga de gerar PDF usando um navegador instalado no Windows foi substituída na versão em nuvem.

## Backups automáticos

O servidor protege todas as contas antes e depois das alterações. As cópias completas ficam no armazenamento privado R2, com retenção de 30 dias, e uma rotina na nuvem cria e verifica uma cópia diária às 2h em `America/Sao_Paulo`, mesmo com o aplicativo fechado. As contas sem O.S também são incluídas. Na tela **Backups**, administradores podem conferir data, total de contas e registros, baixar o JSON verificado ou criar outra cópia.

Planilhas e relatórios ficam em `backups/usuarios/LOGIN-ID/AAAA-MM-DD/`, separados nas subpastas `planilhas` e `relatorios`. Na tela **Backups**, o botão **Planilhas e relatórios** mostra essas pastas e os downloads de cada técnico. A planilha CSV pode ser aberta no Excel; o relatório HTML pode ser aberto no navegador e impresso como PDF. A cópia completa do sistema fica separada em `backups/sistema/AAAA-MM-DD/`.

Consulte [BACKUP_AUTOMATION.md](BACKUP_AUTOMATION.md) para o protocolo do agendamento, recuperação de falhas e aquisição de acesso sem credenciais em arquivos ou prompts. A migração `0001_backups.sql` adiciona somente o catálogo; os arquivos ficam fora do banco principal. O download e a rotina diária verificam o checksum do arquivo. Sessões abertas e segredos de ambiente são excluídos dos backups.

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

`public/` contém as telas; `worker/api.mjs`, as regras e permissões; `worker/backups.mjs`, as cópias e verificações; `worker/router.mjs`, as rotas; `scripts/build.mjs`, o empacotamento em um Worker ESM. As migrações versionadas ficam em `drizzle/`. O manifesto `.openai/hosting.json` declara o projeto Sites, a ligação D1 `DB` e o armazenamento privado R2 `BUCKET`.

Configure `BOOTSTRAP_TOKEN` como segredo de ambiente no provedor. Nunca adicione senhas, tokens, arquivos de produção, banco local ou backups ao repositório. Após o cadastro inicial, as rotas de configuração e importação inicial são bloqueadas automaticamente.

Os testes cobrem migração inicial, criação simultânea do primeiro administrador, isolamento de contas, relatórios consolidados, duplicidade de O.S entre técnicos, permissões administrativas, versões concorrentes, exclusões, troca de senha, revogação de sessões e limite de tentativas de login.
