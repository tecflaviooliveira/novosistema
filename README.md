# Controle de Produção

Aplicação web com contas próprias e banco SQLite persistente. Pode ser publicada como aplicação Node.js na Hostinger Premium. O repositório GitHub é `tecflaviooliveira/novosistema`.

## Publicar na Hostinger Premium

O projeto usa Node.js 22 e SQLite local para os dados, além de arquivos privados no disco para backups. Isso substitui os bindings Cloudflare D1/R2 ao executar na Hostinger. A pasta de dados deve ficar fora da pasta de implantação para que novos deploys não a removam.

1. No hPanel, abra **Websites → Criar site → Web App** e escolha o domínio ou um domínio temporário.
2. Selecione **Importar repositório Git**, conecte o GitHub e escolha `tecflaviooliveira/novosistema`, branch `main`.
3. Use o preset **Other**, Node.js **22.x**, diretório raiz `/`, sem comando de build e arquivo de entrada `server.mjs` (ou o comando de inicialização `npm start`, conforme o formulário exibido).
4. Nas variáveis de ambiente do app, defina `BOOTSTRAP_TOKEN` com um valor aleatório longo e exclusivo. Defina também `DATA_DIR` para uma pasta persistente gravável fora dos arquivos de deploy, por exemplo `/home/USUARIO/private/novosistema-data`.
5. Publique o app e use o endereço HTTPS para abrir `/login.html#setup=SEU_TOKEN`. Crie o primeiro administrador; depois disso, o token inicial deixa de funcionar.
6. Para manter uma cópia diária, em **Advanced → Cron Jobs**, crie um job diário que execute `scripts/backup.mjs` com Node.js 22 e carregue o mesmo arquivo de ambiente do app (`--env-file=.../hbuilds/config/.env`). O horário do cron é UTC; 05:00 UTC corresponde a 02:00 em São Paulo. Confira o resultado `ok: true` no log do job.

O banco fica em `DATA_DIR/production.sqlite` e os arquivos de backup em `DATA_DIR/backups`. Guarde essa pasta em um local persistente da conta e mantenha os backups da hospedagem ativos. Não coloque `DATA_DIR` dentro de `public`, do repositório ou de uma pasta substituída pelo deploy. O `.env.example` mostra os nomes das variáveis; segredos reais ficam somente no hPanel.

O Hostinger Premium oferece deploy Node.js a partir de repositório GitHub e novo deploy a cada push na branch selecionada, conforme o [guia oficial de publicação Node.js](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/). Os cron jobs Node.js carregam variáveis de ambiente somente quando o comando usa `--env-file`; consulte o [guia oficial de cron para Node.js](https://www.hostinger.com/support/how-to-run-cron-jobs-for-node-js-websites-at-hostinger/).

> O app ainda pode ser empacotado para a infraestrutura Cloudflare descrita em `.openai/hosting.json`; para Hostinger, publique o servidor Node.js acima.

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

`public/` contém as telas; `worker/api.mjs`, as regras e permissões; `worker/backups.mjs`, as cópias e verificações; `worker/router.mjs`, as rotas; `server.mjs`, o servidor Node.js da Hostinger; `scripts/build.mjs`, o empacotamento alternativo em Worker ESM. As migrações versionadas ficam em `drizzle/`.

Configure `BOOTSTRAP_TOKEN` como segredo de ambiente no provedor. Nunca adicione senhas, tokens, arquivos de produção, banco local ou backups ao repositório. Após o cadastro inicial, as rotas de configuração e importação inicial são bloqueadas automaticamente.

Os testes cobrem migração inicial, criação simultânea do primeiro administrador, isolamento de contas, relatórios consolidados, duplicidade de O.S entre técnicos, permissões administrativas, versões concorrentes, exclusões, troca de senha, revogação de sessões e limite de tentativas de login.
