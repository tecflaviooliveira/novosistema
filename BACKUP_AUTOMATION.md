# Backup automático de todas as contas

O servidor cria cópias completas antes e depois das alterações de produção e de contas. Os arquivos JSON ficam no R2 privado `BUCKET`; a tabela `backups` contém apenas o catálogo. A retenção é de 30 dias. Cópias com o mesmo estado são reaproveitadas, e o backup diário tem uma única cópia por dia no fuso `America/Sao_Paulo`.

As novas cópias usam o formato 2. A cópia completa fica em `backups/sistema/AAAA-MM-DD/`. Cada conta tem uma pasta em `backups/usuarios/LOGIN-ID/AAAA-MM-DD/`, com subpastas `planilhas/` (CSV com UTF-8 e proteção contra fórmulas) e `relatorios/` (HTML estático imprimível). Os arquivos individuais não incluem hashes de senha. O catálogo `backup_files` relaciona cada arquivo à conta e ao snapshot. A rotina diária verifica também os arquivos de todas as pastas. A retenção remove em conjunto os arquivos individuais e a cópia completa expirada. Cópias antigas permanecem disponíveis no formato JSON original.

As cópias incluem usuários, perfis, hashes de senha, produção atual, histórico, resumos e eventual importação inicial pendente. Não incluem senhas em texto, cookies, sessões, tokens de serviço ou segredos de ambiente. Administradores podem listar, criar e baixar cópias na tela **Backups**. Usuários comuns não têm acesso aos arquivos globais.

## Rotina na nuvem

Para cada execução, consulte o Site vinculado com `Sites.get_site`. Obtenha `current_live_url` e `siwc_bypass_bearer_token` dessa resposta, sem imprimir, salvar em arquivo ou incorporar o token no agendamento. Se o acesso estiver ausente, reporte a falha sem criar ou rotacionar credenciais.

O cliente público e sem credenciais é `CURRENT_LIVE_URL/backup-service.js`; o protocolo também pode ser consultado em `/api/backup-job/instructions`. Baixe o cliente em um diretório temporário e execute com Node.js, passando uma linha JSON no stdin oculto: `url`, `serviceToken` e `mode: "daily"`. O cliente nunca salva credenciais e imprime somente metadados da cópia verificada. `mode: "verify"` verifica novamente a última cópia, sem criar outra. Não use o modo interno `key` nas execuções agendadas.

O servidor aceita apenas solicitações assinadas por HMAC-SHA256. A chave é SHA-256 do token de serviço do próprio Site e fica em `BACKUP_SIGNING_KEY`, como segredo de ambiente. O token original é enviado exclusivamente ao próprio Site, no cabeçalho oficial `OAI-Sites-Authorization`. A assinatura cobre o corpo exato e o horário; solicitações com mais de cinco minutos são recusadas. A rota de serviço permite somente criar o backup diário e verificar sua integridade; não permite baixar dados nem alterar a produção.

Se o token de serviço do Site for rotacionado, um administrador da hospedagem deve atualizar `BACKUP_SIGNING_KEY` e republicar. Nunca registre o token em prompts, arquivos, logs ou repositórios. `BACKUPS_REQUIRED=1` impede novas alterações quando não é possível proteger o estado anterior. Uma falha depois de salvar os dados é informada na tela e pode ser corrigida pela próxima execução ou pelo administrador.

O download verifica SHA-256 e tamanho. A geração diária lê novamente o objeto salvo e confere o conteúdo e a presença de todas as contas. Restauração de uma cópia deve ser tratada como uma operação separada e explicitamente autorizada.
