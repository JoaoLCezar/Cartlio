# Relatório final de auditoria — Cartlio/Quadrics (piloto)

Data: 11/12/2026 · Branch `codex/quadrics-pilot-preparation` (HEAD `7d537e5`, PR #11) · Ambiente de teste: VM Azure `VM-Linux-Teste02` (acesso por túnel SSH) + Supabase hospedado `Cartlio-Homologacao`.

Convenção: **provado** = executado e observado nesta auditoria; **não provado** = sem evidência. Nenhum resultado abaixo foi presumido.

---

## A. Resumo executivo

- **Estado atual:** o fluxo principal do produto funciona de ponta a ponta no ambiente de homologação: cadastro/login, workspace, galeria, upload, processamento com marca d'água, link do cliente, seleção, envio da seleção e download do original.
- **Problemas críticos abertos:** nenhum comprovado. Foram encontrados e **corrigidos** 6 defeitos de severidade média a alta (seção D), todos já no PR #11.
- **Confiabilidade dos dados:** os números exibidos (limite de seleção, contagem de fotos, cotas) foram rastreados até a origem (SQL/RPC) e cobertos por pgTAP; no teste manual a contagem "2 de 10" e a lista de fotos selecionadas conferiram com o banco. Reconciliação com uma fonte externa independente **não** foi feita (não há uma).
- **Riscos que pedem atenção antes de cliente real:** upload com R2 real nunca foi exercitado (só mocks e pgTAP), não há SMTP (nenhum e-mail sai), não há HTTPS/domínio público, VM de 1 GiB sem backup externo.
- **Condições para produção:** **não demonstradas.** Para um piloto fechado em homologação, sim, com as ressalvas da seção G.

## B. Cobertura da auditoria

Critérios explícitos (sem porcentagem de "qualidade"):

| Item | Valor | Fonte |
|---|---|---|
| Arquivos versionados | 366 (103 `.mjs`, 101 `.sql`, 75 `.ts`, 39 `.tsx`, 17 `.md`) | `git ls-files` |
| Arquivos alterados pelo PR #11 | 102 (+5.361 / −306), 15 commits | `git diff --stat main..HEAD` |
| Migrations | 77 (3 novas: `20261229000100/200/300`) | `supabase/migrations` |
| Arquivos de teste pgTAP | 24 | `supabase/tests/database` |
| Testes unitários/integração (node:test) | **238 executados, 238 aprovados, 0 falhas** — rodados em 11/12 no HEAD | `npm test` |
| ESLint | 0 erros — rodado em 11/12 no HEAD | `npm run lint` |
| TypeScript (`tsc --noEmit`) | 0 erros — rodado em 11/12 no HEAD | `npm run typecheck` |
| `npm audit --omit=dev` | 0 vulnerabilidades — rodado em 11/12 no HEAD | `npm audit` |
| CI do PR #11 | 4/4 verificações aprovadas no HEAD | página do PR (não inspecionei o conteúdo de cada check) |
| pgTAP (execução completa registrada) | 21 arquivos / 677 asserções aprovadas em 07/12 — **anterior** às correções de 09/12 | log da sessão |
| E2E Playwright (execução completa registrada) | 11/11 aprovados em 07/12 — **anterior** às correções de 09/12 | log da sessão |
| Teste manual no navegador contra a VM | ver tabela de funcionalidades | esta sessão |

**Limitações:** não calculei um inventário "arquivo a arquivo examinado vs. não examinado" com rigor; portanto **não declaro porcentagem de cobertura**. O pgTAP e o E2E **não foram reexecutados completos no HEAD final** nesta rodada (as migrations novas foram aplicadas na homologação hospedada e têm testes pgTAP próprios). Sem testes de carga, de celular, de R2 real nem de e-mail.

## C. Diagnóstico por área

| Área | Estado | Risco | Evidências |
|---|---|---|---|
| Arquitetura | Coerente (Next.js 16 + Supabase com RLS e RPCs, worker de manutenção separado, storage privado) | Baixo | Mapeamento do repositório; `Dockerfile` com alvos `runner`/`maintenance`; `deploy/compose.azure-smoke.yaml` |
| Integridade do código | Aprovada nas verificações estáticas | Baixo | 238 testes, lint e tsc limpos no HEAD |
| Confiabilidade dos dados | Parcialmente validada | Médio | Limite de seleção e contagens corrigidos e testados (pgTAP); conferência manual "2 de 10"; sem fonte externa para reconciliar |
| Regras de negócio | Preservadas; nenhuma regra alterada sem autorização | Baixo | Diffs do PR; correções só de bugs |
| Funcionalidades | Validadas parcialmente (tabela abaixo) | Médio | Teste manual na VM |
| Segurança | Sem achado crítico; `service_role` limitado a leitura nas tabelas do worker; escrita direta em `photos` negada (comprovado: 403 `42501`) | Médio | RLS/pgTAP, `npm audit` 0, teste de escrita negada. Não houve pentest |
| Integrações | Supabase (Auth, Postgres, Storage) comprovado; R2 e SMTP **não validados** | Alto para R2/SMTP | R2 só com mocks/pgTAP; Auth recusa `example.com` e e-mail de confirmação exige SMTP |
| Desempenho | Não medido | Médio | VM de 1 GiB; processamento de fotos de teste (~46 KB) levou ~1 min incluindo a espera do timer; nada com fotos grandes |
| Tratamento de erros | Majoritariamente adequado; 2 pontos fracos (D7, D8) | Baixo | Mensagens de seleção já enviada corrigidas; cadastro engole o motivo do erro |
| Testes automatizados | Fortes (238 unitários, 24 pgTAP, 11 E2E) | Baixo | Seção B |

**Matriz de funcionalidades** (VALIDADA / PARCIAL / COM PROBLEMAS / NÃO VALIDADA):

| Funcionalidade | Classificação | Base |
|---|---|---|
| Login, perfil, workspace | VALIDADA | Manual na VM |
| Cadastro com confirmação por e-mail | NÃO VALIDADA | Sem SMTP; usuário de teste criado pela API admin |
| Criar/publicar galeria | VALIDADA | Manual |
| Upload de fotos (Supabase Storage) | VALIDADA | 4 fotos enviadas; sessões concluídas |
| Upload via R2 (simples e multipart) | NÃO VALIDADA em ambiente real | Mocks, pgTAP e E2E local apenas |
| Processamento + marca d'água | VALIDADA PARCIALMENTE | Texto agora renderiza; só vi preview 400×267 px |
| Link do cliente, galeria pública, seleção, limite | VALIDADA | Manual |
| Envio final da seleção e bloqueio posterior | VALIDADA | Manual; persiste após recarregar |
| Reenvio da seleção por chamada direta à API | NÃO VALIDADA | Só a interface foi observada |
| Download do original (fotógrafo) | VALIDADA | JPEG de 46 KB devolvido pelo link assinado |
| Downloads liberados ao cliente / ZIP | VALIDADA PARCIALMENTE | Testes unitários do ZIP; fluxo do cliente não repetido na VM |
| Notificações por e-mail | NÃO VALIDADA | Sem SMTP |
| HTTPS/domínio público | NÃO VALIDADA | Acesso só por túnel SSH |

## D. Problemas identificados

**Erros comprovados (todos corrigidos no PR #11):**

| ID | Sev. | Descrição | Evidência | Correção |
|---|---|---|---|---|
| D1 | Alta | O limite de seleção contava fotos inválidas (não prontas ou em exclusão) | pgTAP novo; teste manual | Migration `20261229000100` |
| D2 | Média | A marca d'água usava o nome interno do workspace em vez da marca pública | Teste do worker | Worker usa a marca pública (padrão "Quadrics") |
| D3 | Alta | O `service_role` não lia as tabelas usadas pelo worker; manutenção falhava | Erro de permissão no worker | Migration `20261229000200` (somente leitura) |
| D4 | Alta | O worker não encerrava reservas R2 travadas nem destravava exclusões; 3 achados importantes e 5 menores na revisão | Revisão do PR + testes | Migration `20261229000300`, ajustes em `scripts/` e testes |
| D5 | Média | Seleção já enviada era reportada de forma confusa; nomes de arquivo contados por unidade em vez de code points | Teste manual/unitário | `c5dddc3` |
| D6 | Média | Marca d'água renderizava quadrados vazios: a imagem Debian não tem fontes | Preview com quadrados; depois texto legível na foto 1 e na foto 4 | `Dockerfile`: `fontconfig` + `fonts-dejavu-core` (`7d537e5`) |

**Riscos potenciais e melhorias (não corrigidos):**

| ID | Sev. | Descrição |
|---|---|---|
| D7 | Baixa | O cadastro mostra mensagem genérica e esconde o motivo (e-mail inválido, por exemplo) |
| D8 | Baixa | A tarefa `notifications` falha em toda execução sem SMTP; o runner sai com código 1 e isso mascara falhas reais |
| D9 | Média | R2 real, SMTP e HTTPS nunca exercitados (pendência de validação, não defeito demonstrado) |
| D10 | Média | VM de 1 GiB; fotos grandes e a sharp podem estourar memória (não medido) |
| D11 | Média | Sem backup fora da VM |
| D12 | Baixa | Não há caminho administrativo para reprocessar a marca d'água de fotos já prontas (as fotos 2 e 3 de teste continuam com a marca antiga) |
| D13 | Baixa | Observei uma vez `examined: 0` com fotos `pending` (provável corrida de timing) e não investiguei se o timer roda realmente a cada minuto |
| D14 | Baixa | Avisos de ferramentas (`MODULE_TYPELESS_PACKAGE_JSON`, `DEP0190`) nos testes |

## E. Plano de correção

1. **Antes de qualquer cliente real:** configurar SMTP e validar cadastro e e-mails (D9); domínio + HTTPS (D9); backup fora da VM (D11).
2. **Antes de trocar para R2:** teste real com bucket de homologação (CORS, multipart, fechamento de reservas) e segunda revisão independente do diff de R2 (D9).
3. **Operação:** redimensionar a VM e medir o processamento com fotos grandes (D10); investigar a cadência do timer e o `examined: 0` (D13).
4. **Qualidade:** mostrar o motivo do erro de cadastro (D7); separar a falha de `notifications` do status geral do runner (D8); caminho de reprocessamento (D12).

## F. Validação pós-correção

Executado e observado:
- `npm test`: 238/238 aprovados; `npm run lint` e `npm run typecheck` limpos; `npm audit --omit=dev`: 0 vulnerabilidades (11/12, HEAD `7d537e5`).
- CI do PR #11: 4/4 aprovadas.
- D1: seleção "2 de 10" correta no navegador, envio e bloqueio persistiram.
- D3/D4: migrations aplicadas na homologação hospedada; o worker passou a processar (4 de 4 fotos `ready`, 0 falhas).
- D6: foto 4, processada pela imagem nova, mostra "Quad…" legível; antes aparecia quadrado vazio.
- Regressão no fluxo manual: login, galeria, upload, link do cliente e download do original seguem funcionando.

Não executado nesta rodada: pgTAP completo e E2E completo no HEAD final (últimas execuções completas: 07/12); R2 real; e-mail; carga.

## G. Parecer técnico final

**APTO COM RESSALVAS — apenas para piloto fechado em homologação.**

Justificativa: o fluxo principal foi comprovado de ponta a ponta contra a infraestrutura real (Supabase hospedado + VM), os defeitos encontrados foram corrigidos e revalidados, e as verificações estáticas e de testes estão limpas. Nenhum defeito crítico aberto.

Ressalvas que impedem o veredito de produção pública (**para uso aberto, o veredito é INCONCLUSIVO** nesses pontos):
1. R2 real não validado.
2. Sem SMTP, nenhum e-mail sai e o cadastro não se autoconfirma.
3. Sem HTTPS/domínio; acesso só por túnel.
4. VM pequena, sem backup externo e sem teste de carga/celular.
5. pgTAP e E2E completos não reexecutados no HEAD final.

O merge do PR #11 é decisão sua; não há impedimento técnico conhecido para ele.
