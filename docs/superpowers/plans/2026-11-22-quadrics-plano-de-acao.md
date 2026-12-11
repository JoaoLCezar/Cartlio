# Plano de ação do Quadrics

**Objetivo.** Entregar um MVP pronto para um piloto com dois ou três fotógrafos, com galerias privadas, portfólio público, arquivos no R2 e operação acompanhada na Azure.

**Arquitetura proposta.** Manter Next.js, TypeScript, Supabase Auth e PostgreSQL com controles de acesso por estúdio. Preparar o R2 como armazenamento privado e conservar a leitura dos arquivos que já estão no Supabase durante a transição. Rodar a aplicação e a manutenção em containers separados na Azure. Registrar a decisão de manter as migrações SQL atuais em vez de introduzir Prisma no MVP.

**Referências.** Documento Mestre do Quadrics, [roteiro de adaptação](../../14-adaptacao-quadrics.md) e [infraestrutura e segurança](../../13-infraestrutura-seguranca.md).

## Ponto de partida

- **No código:** marca Quadrics, cadastro, painel por estúdio, clientes, galerias, upload com retomada, processamento de fotos, links com PIN, seleção, downloads autorizados e portfólio público básico.
- **Preparado para evoluir:** camada de leitura de mídia, fluxo de upload separado do transporte e Compose de produção com proxy e manutenção agendada.
- **Pendente de execução:** linha de base validada com as alterações atuais, integração R2, aplicação das migrações de marca e portfólio no ambiente, implantação e ensaio do piloto.

## Entrega 1 — Consolidar a base local

**Prioridade imediata.** Serve de referência para comparar as mudanças seguintes.

- [x] Inventariar as alterações existentes no repositório. Revisar por frente: marca e portfólio, armazenamento, testes e infraestrutura. Preservar o trabalho em andamento.
- [x] Aplicar as migrações pendentes no Supabase local. As migrações de marca e portfólio foram aplicadas sem reset; as contagens de contas, estúdios, galerias, fotos e links ficaram iguais antes e depois.
- [x] Registrar lint, TypeScript, build, testes unitários, testes de banco e testes de ponta a ponta. Registrar falhas com cenário, resultado e correção.
- [x] Exercitar em testes locais o ciclo do fotógrafo, desde o cadastro até o envio de fotos, e a visão móvel do cliente sem conta para seleção e entrega, PIN, expiração e downloads. Confirmar isolamento entre estúdios. Repetir em celulares reais na homologação.
- [x] Confirmar que rascunhos do portfólio e fotos excluídas da seleção ficam indisponíveis pelo endereço direto da imagem. Conferir publicação e apresentação em viewport móvel.

**Concluída quando:** há uma versão de referência que pode ser construída e reproduzida, com os fluxos críticos e as permissões validados.

**Registro local em 22/11/2026.** As duas migrações foram aplicadas incrementalmente. Antes e depois, o banco tinha 7 contas, 4 estúdios, 3 galerias, 2 fotos e 3 links. Next.js e `eslint-config-next` foram atualizados para 16.4.6 depois que o verificador de segurança bloqueou o primeiro build do Playwright. Um teste da limpeza de limites de acesso foi isolado dos registros antigos encontrados no banco local. Passaram lint, TypeScript, build de produção usado pelo Playwright, 131 testes unitários, 568 verificações de banco e os 10 testes no navegador. A auditoria do npm não reportou alertas nas dependências de produção e listou sete moderados na árvore de desenvolvimento.

## Entrega 2 — Preparar a transição de armazenamento no código

**Depende da Entrega 1.** Desenvolver e verificar localmente antes de ativar o R2.

- [x] Registrar a origem dos arquivos nas sessões e fotos. A migração `20261218000100_photo_storage_provider.sql` mantém os registros legados no Supabase, e a confirmação grava na foto o provedor da sessão. Só o Supabase está habilitado. Validar o mesmo contrato com dois provedores antes da ativação do R2.
- [x] Separar a consulta de metadados do Supabase da finalização no PostgreSQL. A rotina privada compara provedor, chave, tamanho e tipo com a reserva.
- [x] Preparar o leitor autenticado de metadados do R2. Validar provedor, formato da chave e os metadados retornados com testes simulados, mantendo o leitor fora do fluxo ativo.
- [x] Conectar a consulta de metadados à finalização privada em um módulo de servidor, com nova verificação de escopo no banco. Registrar o ETag e recusar tentativas de confirmação repetida com metadados diferentes. Manter desligados os endpoints e as reservas do R2.
- [x] Preparar URLs de envio simples com escrita condicional e leitura do worker condicionada ao ETag registrado. Verificar a assinatura, os limites da reserva e respostas de objeto substituído com testes simulados.
- [x] Usar o ETag também no download individual e no ZIP, com transmissão em fluxo, identidade por arquivo no manifesto e reconciliação de pacotes interrompidos.
- [x] Registrar autorizações antes de assinar um PUT e separar a reconciliação por provedor. Liberar sessões R2 expiradas sem autorização e conservar a cota das sessões que ainda podem gerar um arquivo.
- [x] Preparar as operações do R2 por partes em código local. Assinar partes pelo tamanho esperado, conferir a lista real antes de concluir, exigir criação condicional e verificar encerramento explícito do identificador após abortar.
- [x] Persistir intenção e identificador da transferência por partes no banco. Garantir que não há conclusão concorrente nem objeto órfão antes de liberar a cota. Aplicar a regra também à exclusão de galeria ou estúdio. As migrations `20261223000100_r2_multipart_state.sql` e `20261224000100_r2_multipart_state_hardening.sql` guardam o estado e o identificador, controlam conclusão/cancelamento, mantêm a cota até a confirmação e bloqueiam exclusões enquanto há operação pendente.
- [x] Em `src/lib/media-storage.ts`, no worker de imagens e nas rotinas de manutenção, explicitar a origem dos objetos lidos, produzidos e removidos. Cobrir o acesso do painel, galeria pública, portfólio, download individual, ZIP, auditoria e backup. Derivados e logos podem continuar no Supabase na primeira ativação, com origem registrada ou configurada de forma explícita.
  - [x] Centralizar a política: originais seguem o provedor salvo na foto; prévias, miniaturas e logos continuam explicitamente no Supabase.
  - [x] Isolar e testar a leitura de originais pelo worker: R2 usa leitura verificada, registros legados continuam no Supabase e provedores desconhecidos falham sem buscar bytes.
  - [x] Servir originais do painel por uma rota autenticada que escolhe Supabase ou R2 após confirmar workspace, galeria e foto.
  - [x] Tornar a exclusão da manutenção dependente do provedor. Para R2, aguardar a expiração das autorizações de envio, conferir ETag, tamanho e tipo antes de apagar, e manter o registro até duas confirmações de ausência separadas por cinco minutos.
  - [x] Proteger auditoria e backup contra resultados incompletos: o relatório separa referências por provedor e falha como incompleto quando há referência R2 sem inventário físico; o backup exige a validação dos originais e recusa envios R2 ativos.
  - [x] Preparar o inventário físico do R2 na auditoria somente de leitura. A opção explícita `--r2` pagina o bucket, compara chaves e tamanhos dos objetos das sessões, confere tamanho e ETag dos originais associados a fotos e inclui os bytes no relatório por workspace.
  - [ ] Executar a comparação com o bucket privado de homologação e resolver eventuais divergências. Isso requer bucket e credenciais disponíveis.
  - [x] Preparar o backup formato 5 com originais R2 separados, conferência de chaves/tamanho/ETag e hashes, bloqueio de envios ativos e recusa de objetos sem referência.
  - [x] Preparar a restauração local descartável: conferir as referências, copiar os originais R2 para o Supabase temporário e converter o provedor só nessa cópia para validar os fluxos sem escrever no R2.
  - [ ] Ensaiar backup e restauração com o bucket R2 privado de homologação. Até concluir o ensaio físico, manter o R2 desativado.

**Concluída quando:** a aplicação segue operando integralmente com o Supabase e sabe distinguir a origem de uma foto ou envio, sem alterar o comportamento de registros legados.

**Verificação local em 23/11/2026.** Passaram lint, TypeScript, 157 testes unitários, 607 verificações de banco e 10 testes no navegador. O Compose foi validado, a imagem web foi construída e o container respondeu às verificações locais. A auditoria do npm encontrou zero alertas nas dependências de produção e sete moderados na árvore de desenvolvimento. Um backup criptografado foi verificado e restaurado em uma instância descartável, com 42 tabelas, 7 objetos e acesso aos originais e às prévias. O teste de ponta a ponta da cópia restaurada passou e a instância descartável foi removida. As operações R2 foram simuladas; o provedor permanece desativado.

**Verificação local em 23/11/2026 — estado multipart.** Passaram 641 verificações de banco, 160 testes unitários, ESLint, TypeScript e o teste E2E de ciclo de upload. O lint do schema não apontou erros; reportou quatro avisos existentes em outras funções. As duas migrations foram aplicadas somente ao Supabase local. O R2 permanece desativado e as restrições do banco continuam permitindo apenas o Supabase.

**Verificação local em 23/11/2026 — acesso e exclusão por provedor.** Passaram 657 verificações de banco, 174 testes unitários, ESLint sem avisos, geração de tipos, TypeScript, build E2E e os fluxos E2E de upload/exclusão e compartilhamento de galeria. A migration `20261225000100_provider_aware_photo_deletion.sql` foi aplicada somente ao Supabase local. O lint SQL manteve quatro avisos preexistentes em funções sem relação com esta mudança. A auditoria somente de leitura encontrou um original órfão no Supabase local; ele não foi removido e precisa ser conferido antes do piloto. O R2 continua desativado e as restrições de provedor continuam aceitando apenas Supabase.

**Verificação local em 23/11/2026 — inventário, backup e restauração R2.** A auditoria ganhou a opção `--r2` para inventariar o bucket por paginação e comparar chaves, tamanho e ETag com as referências, sem habilitar o provedor nos fluxos de envio. O backup formato 5 inclui originais verificados e a restauração descartável os valida em Supabase. A execução real depende de credenciais e bucket de homologação; o R2 continua desativado até esse ensaio.

**Verificação local em 23/11/2026 — revisão do inventário.** A suíte passou com 188 testes; ESLint, geração de tipos do Next, TypeScript, `backup-local --dry-run` e `git diff --check` também passaram. A auditoria agora detecta objetos de envio R2 cujo tamanho diverge do declarado pela sessão; o teste desse caso foi observado falhar antes da correção e passar depois. O ensaio com bucket R2 privado continua pendente, e a auditoria contra o Supabase local depende de o Docker estar acessível neste ambiente.

**Desenvolvimento local em 24/11/2026 — reserva R2.** Foi preparado um seletor server-side que mantém Supabase como padrão e exige as credenciais privadas completas antes de aceitar R2. A migration adiciona uma reserva R2 somente para `service_role`, vinculada ao membro, galeria, chave derivada e cota do workspace. Ainda falta conectar essa reserva às rotas e ao fluxo de envio; o R2 permanece desativado. A suíte unitária passou com 193 testes, junto com ESLint, geração de tipos, TypeScript e `git diff --check`. As verificações SQL não foram executadas nesta etapa.

**Desenvolvimento local em 24/11/2026 — endpoint de reserva.** O cliente agora pede a reserva Supabase a uma rota do servidor. Ela confere origem, sessão, campos e tamanho do pedido antes de gravar; o seletor R2 é recusado antes de criar sessão enquanto envio, retomada, cancelamento e reconciliação não estiverem conectados. A suíte passou com 197 testes, a geração de tipos e o TypeScript passaram; o ESLint não encontrou erros e manteve um aviso preexistente em `tests/restore-check.test.mjs`. A migration R2 continua sem aplicação e sem teste SQL.

**Desenvolvimento local em 24/11/2026 — autorização de envio direto.** Foi adicionada uma rota autenticada que valida origem e corpo limitado, registra a autorização no PostgreSQL e só então devolve a URL temporária do R2; erros internos não são enviados ao navegador. A rota ainda não é chamada pelo cliente e o R2 segue bloqueado na reserva. Passaram 199 testes, build do Next, geração de tipos, TypeScript, lint dos arquivos alterados e `git diff --check`. A migration R2 segue sem aplicação.

**Desenvolvimento local em 24/11/2026 — confirmação do envio direto.** Foi adicionada a rota autenticada que valida a reserva e os metadados físicos do objeto R2 antes de finalizar a foto no PostgreSQL. O cliente ainda não chama as rotas de autorização e confirmação; a retomada e o cancelamento continuam pendentes. Passaram 199 testes, build do Next, geração de tipos, TypeScript e lint dos arquivos alterados. A migration R2 não foi aplicada.

**Desenvolvimento local em 24/11/2026 — retomada multipart.** O transporte de servidor agora lista as partes recebidas, valida número, tamanho e ETag e permite retomar sem aceitar respostas truncadas ou duplicadas. Assinatura e leitura de partes só funcionam enquanto a sessão permanece em `started`, evitando novas partes durante a conclusão. Passaram 201 testes, incluindo os casos multipart, e o lint dos arquivos alterados. A operação ainda não está exposta ao cliente; R2 permanece desativado.

**Desenvolvimento local em 24/11/2026 — ciclo multipart no servidor.** Foi preparada uma camada que coordena reserva de intenção, início, registro do identificador, leitura e assinatura de partes, conclusão e cancelamento. Se o armazenamento iniciar o envio e o banco falhar ao guardar o identificador, a camada tenta abortar e só libera a reserva após provar o encerramento. O cancelamento multipart só é confirmado com upload fechado e objeto ausente. Passaram 206 testes, lint dos arquivos alterados e `git diff --check`. A camada ainda não está conectada a rotas/cliente nem foi exercitada com bucket real.

**Desenvolvimento local em 24/11/2026 — rota multipart autenticada.** As operações multipart agora podem ser chamadas por uma rota que valida origem, limita o JSON, exige sessão e mantém respostas sem cache e sem detalhes internos. O cliente do R2 só participa dentro dessa rota; o fluxo de envio do produto ainda não chama essa API e não foram usadas credenciais ou bucket reais. Passaram 209 testes, build do Next, geração de tipos, TypeScript, lint dos arquivos alterados e `git diff --check`.

**Desenvolvimento local em 24/11/2026 — reconciliação multipart.** A manutenção passou a processar sessões R2 multipart em cancelamento: aborta o envio, verifica ausência do objeto e só então finaliza a reserva. Falhas ou resultados ambíguos ficam retidos e aparecem no resumo. Sessões sem identificador multipart e envios diretos R2 continuam pendentes. Passaram 212 testes, lint dos arquivos alterados e `git diff --check`; a manutenção não foi executada contra serviços.

**Desenvolvimento local em 24/11/2026 — cancelamento direto seguro.** A rota de operações agora também inicia o cancelamento de uma reserva de PUT direto. Se nenhuma URL foi emitida, o banco cancela a sessão; se já houve autorização, a sessão fica `canceling` e continua ocupando cota, pois a URL não revoga um PUT que já começou. Ainda não há limpeza automática segura dessas reservas diretas. A nova migration e o teste pgTAP estão preparados, mas dependem do Supabase local para execução; R2 segue desativado.

**Desenvolvimento local em 24/11/2026 — transporte R2 no cliente.** O fluxo do painel agora tem suporte de código para PUT direto até 6 MiB, multipart acima disso, retomada pelas partes já recebidas, confirmação após resposta perdida e cancelamento via API autenticada. O endereço retornado para PUT é limitado ao endpoint HTTPS do R2. A rota de reserva continua recusando R2; portanto, os novos envios permanecem no Supabase. Passaram 221 testes unitários, geração de tipos, TypeScript e build de produção. O lint não encontrou erros e manteve um aviso preexistente em `tests/restore-check.test.mjs`. Os testes pgTAP seguem pendentes porque o Docker local recusou acesso ao serviço; ainda falta validar CORS e o ciclo completo em homologação, sem bucket real nesta etapa.

**Validação local em 24/11/2026 — migrations e pgTAP.** O Docker voltou a responder. As migrations pendentes `20261226000100` e `20261227000100` foram aplicadas ao Supabase local sem reset. O pgTAP expôs que a primeira abria as restrições de provedor para R2 enquanto o restante do plano ainda mantinha R2 desligado. A migration incremental `20261228000100_keep_r2_disabled.sql` restaura Supabase como único provedor permitido e falha se encontrar registros R2. Os fixtures de reserva e confirmação simulam R2 apenas dentro de transações revertidas. Passaram 677 verificações em 21 arquivos pgTAP.

**Desenvolvimento local em 24/11/2026 — cancelamento multipart para todos os novos envios R2.** O cliente passou a usar multipart mesmo para arquivos pequenos; a parte única é a parte final. Isso evita emitir uma URL de PUT direto para novos envios e permite abortar o identificador persistido ao cancelar. O caminho direto fica apenas para retomar reservas antigas. R2 permanece bloqueado no banco e na rota de reservas. Os testes unitários cobrem o novo caminho; falta validar CORS e o ciclo de armazenamento em homologação.

**Desenvolvimento local em 24/11/2026 — reporte da iniciação ambígua.** A reconciliação agora inclui cancelamentos multipart sem identificador persistido no relatório como reservas retidas, sem inicializar o cliente R2 nem presumir que não existe upload no provedor. Esses casos seguem exigindo uma recuperação manual segura.

**Desenvolvimento local em 24/11/2026 — política CORS.** Foi adicionado `npm run r2:cors:policy`, que gera uma política R2 limitada à origem HTTPS definida em `QUADRICS_APP_URL`, ao método `PUT` e aos cabeçalhos necessários para novos uploads multipart e reservas PUT antigas. A política não permite origens curingas e ainda não foi aplicada. O bucket, o domínio e a validação real pelo navegador seguem pendentes.

**Validação de configuração em 24/11/2026.** A revisão encontrou que o seletor de armazenamento ainda lia apenas `CARTLIO_ORIGINAL_STORAGE_PROVIDER`, apesar do contrato documentado já priorizar `QUADRICS_`. O seletor agora aceita o prefixo novo, mantém o antigo como fallback (inclusive quando o valor novo está vazio) e bloqueia R2 antes de criar reserva. O teste foi observado falhar antes da correção e passar depois. Nesta rodada passaram 226 testes unitários, lint sem erros com um aviso preexistente, geração de tipos, TypeScript, build de produção e `git diff --check`. O pgTAP local segue em 677 verificações e o E2E de upload/exclusão e isolamento passou na execução anterior; o R2 não foi ativado nem acessado.

**Desenvolvimento local em 24/11/2026 — origem dos originais no worker.** A leitura foi isolada em `scripts/lib/original-photo-reader.mjs`: originais R2 passam pelo leitor verificado, registros legados continuam no Supabase e valores de provedor desconhecidos falham sem tentar acessar armazenamento. Divergências em objetos R2 seguem classificadas como foto inválida para que as prévias sejam removidas pelo worker. A revisão da integração também corrigiu a chamada do worker para usar a nova assinatura do leitor. Os três cenários têm testes próprios; bucket real não é necessário para validá-los. Passaram 229 testes unitários, build de produção, geração de tipos, TypeScript e `git diff --check`. ESLint terminou sem erros e manteve um aviso preexistente em `tests/restore-check.test.mjs`.

**Auditoria local em 24/11/2026 — original órfão.** A auditoria somente de leitura confirmou 1 original sem referência, um PNG de 93 bytes criado em 22/10/2026, sem vínculo em `photos` ou `upload_sessions`. O modo de simulação da limpeza o listou como candidato; nenhum objeto foi removido. A remoção fica pendente de decisão, pois se trata de dado persistido no Supabase local.

**Preparação local do R2 em 24/11/2026.** O gerador CORS agora oferece `--local`, que limita origem HTTP a `localhost:3000` para ensaios pelo navegador. A geração padrão ainda exige HTTPS. O bucket e o token S3 não foram criados, e o R2 continua bloqueado no banco. A capacidade recomendada para o piloto passa a ser 2 vCPUs/4 GB; 1 vCPU/1 GB fica restrito a testes curtos sem dados reais.

**Validação local em 24/11/2026 — segunda rodada.** Passaram 677 verificações pgTAP em 21 arquivos, 223 testes unitários, geração de tipos, TypeScript e build de produção. O lint geral não encontrou erros; persistiu um aviso antigo em `tests/restore-check.test.mjs`. O lint SQL não encontrou erros e manteve quatro avisos existentes em funções sem relação com estas mudanças. O R2 segue desativado; não houve acesso a bucket ou credenciais R2.

## Entrega 3 — Integrar e validar o R2

**Depende da Entrega 2.** Configurar primeiro um bucket privado de homologação. Os segredos ficam no servidor.

- [ ] Criar o transporte R2 e habilitar somente por configuração. Usar multipart para novos envios, guardar o identificador e permitir retomar e cancelar com segurança. Manter o PUT direto apenas para reservas existentes durante a transição.
  - [x] Preparar o seletor server-side, com Supabase como padrão, e a reserva R2 exclusiva de serviço, que valida membro, workspace, galeria, metadados, chave e cota.
  - [x] Conectar a reserva Supabase ao cliente por uma rota autenticada e protegida contra chamadas de outra origem.
  - [x] Preparar a rota autenticada para assinar um PUT R2 somente depois de registrar a autorização no banco.
  - [x] Preparar a rota autenticada de confirmação, que valida o objeto no R2 antes de registrar a foto.
  - [x] Preparar validação das partes multipart já recebidas para permitir a retomada segura.
  - [x] Preparar coordenação testável do ciclo multipart, mantendo reserva e estado quando a limpeza não pode ser provada.
  - [x] Preparar uma rota autenticada para expor as operações multipart sem ligar o cliente de upload.
  - [x] Integrar a reconciliação das sessões multipart canceladas à manutenção, mantendo reservas ambíguas retidas.
  - [x] Preparar cancelamento de PUT direto sem liberar cota após emissão de URL assinada.
  - [x] Preparar o transporte no cliente para multipart novo, inclusive arquivos pequenos, e retomada de reservas multipart ou PUT direto antigas.
  - [x] Manter o banco limitado a Supabase até a ativação planejada; a migration `20261228000100_keep_r2_disabled.sql` fecha o provedor após instalar as funções R2 preparatórias.
  - [x] Integrar reservas R2, operações assinadas e transporte à rota e ao cliente; a reserva permanece bloqueada até homologação real.
  - [x] Gerar política CORS restrita à origem configurada. A política local aceita somente localhost e exige a flag `--local`; a aplicação ao bucket privado segue pendente e a política pública HTTPS depende do domínio.
  - [x] Validar localmente a política CORS: quatro testes específicos passaram; a suíte unitária passou com 230 testes, geração de tipos, TypeScript e build de produção. ESLint sem erros, com um aviso preexistente em `tests/restore-check.test.mjs`. O teste real continua pendente de bucket e credenciais.
- [ ] Com os dois provedores, validar envio pequeno, retomada, confirmação repetida, arquivo divergente, expiração e descarte. Exercitar processamento, miniaturas, download, ZIP com objetos dos dois provedores, exclusão e restauração.
- [ ] Antes de decidir sobre arquivos existentes, inventariar o volume e a origem. Se forem copiados, preservar as chaves, verificar quantidade, integridade e leitura no destino e só então atualizar as referências. Manter as cópias de origem durante o período de observação.
- [ ] Ensaiar a volta do padrão de novos envios ao Supabase. Sessões em andamento e arquivos já gravados no R2 devem continuar acessíveis pelo provedor registrado.

**Ensaio com o bucket privado de homologação.** O cliente do projeto autenticou e listou o bucket. Com dados sintéticos, iniciou um envio, enviou uma parte de 8 MiB por URL assinada, listou a parte para simular a retomada, enviou a parte final e concluiu com escrita condicional. O teste conferiu o ETag nos metadados e comparou todos os bytes do download. Um segundo envio foi cancelado depois da primeira parte e o encerramento foi confirmado. Os objetos de teste foram removidos e sua ausência foi verificada. Ainda faltam CORS no bucket, ensaio no navegador com as rotas e o banco, e backup e restauração com os dois provedores. Os envios normais seguem no Supabase.

**Concluída quando:** o R2 funciona para originais novos em homologação, o acervo anterior continua acessível e o caminho de retorno foi ensaiado.

**Rodada ampliada em 28/11/2026.** Passaram 230 testes unitários, 677 verificações SQL, TypeScript e o build de produção. O ESLint registrou um aviso preexistente. No navegador com Supabase, 10 dos 11 cenários passaram na primeira execução. O cenário de retomada passou isoladamente após atualizar a expectativa para incluir o resumo da reconciliação R2. A imagem Docker de manutenção foi construída e rodou em simulação sem rede. No R2 real, um PNG sintético enviado em uma parte gerou derivados WebP. O ensaio também conferiu expiração, partes incompletas, metadados divergentes e proteção contra sobrescrita. A limpeza deixou o bucket vazio. A auditoria combinada encontrou um original órfão já conhecido no Supabase local. A verificação CORS com URL assinada recebeu HTTP 403 para `http://localhost:3000`, e o envio direto pelo navegador segue pendente.

## Entrega 4 — Homologar na Azure

**Ensaio de restauração local em 28/11/2026.** Um backup criptografado foi verificado e restaurado em um Supabase descartável. A conferência cobriu 42 tabelas, 7 objetos, sessão de membro, workspace, galeria, download de original e prévia. A instância temporária foi removida. O backup não continha objetos R2 porque a base local não tem originais registrados nesse provedor.

**Pode começar junto da Entrega 1.** A validação final do MVP usa a Entrega 3.

**Capacidade inicial recomendada.** 1 vCPU e 1 GB serve para instalação e testes curtos, sem dados reais, mas não é recomendada para o piloto com processamento de imagens. A VPS roda Next.js, Caddy, Docker e o worker Sharp; build e processamento podem ultrapassar a memória disponível. Planejar 2 vCPUs e 4 GB antes de convidar fotógrafos, ou só escolher uma capacidade menor após medições com o fluxo completo e margem de memória. Redimensionar causa reinício e pode exigir desalocação; garantir IP público estático para DNS.

- [x] Definir limites configuráveis de CPU e memória por container para web, proxy e manutenção. Os padrões alocam no máximo 2 vCPUs e cerca de 3,1 GiB de memória, com margem para o sistema em uma VM de 4 GB.
- [x] Limitar o crescimento dos logs de web, proxy e manutenção para evitar que preencham o disco da VPS.
- [x] Configurar o alocador glibc do worker de imagens para reduzir fragmentação de memória no container de manutenção.

**Validação local em 27/11/2026 — limites dos containers e logs.** `docker compose config` com o perfil de manutenção confirmou os limites padrão e uma segunda configuração personalizada; o total padrão é 2 vCPUs e 3,125 GiB de memória. Também confirmou o driver `local`, com rotação de três arquivos de 10 MB nos três serviços. A configuração foi analisada sem iniciar containers ou acessar serviços.

- [ ] Resolver o acesso administrativo à VPS, definir hostname e preparar Supabase de homologação separado dos dados reais. Configurar DNS, HTTPS, URLs de autenticação, SMTP e segredos.
- [ ] Subir o servidor e a manutenção com `compose.production.yaml` e os arquivos em `deploy/`. Aplicar migrações, confirmar `/api/ready` e acompanhar as filas e o consumo de memória e CPU.
- [ ] Configurar backups fora da VPS e ensaiar restauração em um ambiente isolado. Registrar com que frequência há cópias, quanto de dado pode ser perdido e em quanto tempo o ambiente pode ser recuperado.
- [ ] Medir tempo de abertura da galeria no celular, tempo do upload até aparecer a prévia, uso da VPS e falhas de notificação. Usar galerias pequenas e uma galeria representativa de um ensaio real. Registrar a linha de base e ajustar concorrência ou recursos com base nos números.
- [ ] Comparar as configurações com o mesmo build, lote e volume de acessos. Fazer upload de fotos grandes enquanto outra pessoa navega e baixa um ZIP. Registrar pico de CPU e memória, reinícios, tempo de geração de prévias e se a fila volta ao normal. Incluir o custo para escolher a menor configuração que mantenha o fluxo estável com folga.

**Concluída quando:** o fluxo completo roda pelo endereço HTTPS, há alertas operacionais e uma cópia de segurança já foi restaurada com sucesso.

## Entrega 5 — Piloto e preparação comercial

- [ ] Convidar dois ou três fotógrafos e acompanhar trabalhos completos. Medir quantos conseguem publicar e entregar uma galeria sem ajuda, quantos concluem seleção ou download e quais problemas se repetem.
- [ ] Registrar o custo mensal de hospedagem, armazenamento e tráfego e como ele varia com cada fotógrafo ativo. Corrigir primeiro bloqueios de entrega, risco de perda ou exposição de dados e dificuldades no celular.
- [ ] Usar o piloto para definir o próximo ciclo. Antes de cobrar, preparar planos, limites comerciais, painel administrativo, assinatura, gateway, termos, privacidade e retenção. Venda de fotos, domínios próprios, personalização avançada e app/PWA entram em ciclos posteriores conforme a demanda.

**Concluída quando:** o piloto tem entregas reais registradas, problemas priorizados e dados suficientes para decidir quando iniciar a etapa comercial.

## Critérios para colocar o MVP em uso

Um fotógrafo deve conseguir criar conta, publicar seu portfólio, enviar fotos, compartilhar uma galeria e concluir uma entrega. O cliente deve conseguir visualizar, selecionar quando solicitado e baixar o que foi autorizado, pelo celular e sem criar conta. O isolamento entre estúdios, o armazenamento privado, a observação da operação e a restauração do ambiente fazem parte da aceitação.
