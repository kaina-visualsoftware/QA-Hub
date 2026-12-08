# Plano — leitura grounded da IA (RAG factual no QA Hub)

> Status: Fases 1 a 4 implementadas no frontend e nos prompts. A Fase 5 (embeddings) foi avaliada no gate de recall e não é necessária agora: a busca lexical foi reforçada com stemming leve e sinônimos de ERP.
> Escopo: geração de casos de teste, posts, revisão pontual e leitura da TF pela IA.

## 1. Objetivo

Fazer a IA **ler a TF inteira antes de escrever**, usar somente fatos sustentados pela fonte, produzir texto natural (não técnico por padrão), não repetir informação e não propor casos que já existem ou que não têm relação com a TF.

Metas iniciais (medidas sobre um conjunto dourado de TFs):

| Meta | Alvo |
| --- | --- |
| Casos com evidência rastreável (fato + linha/campo) | 100% |
| Casos com entidade, número ou tela inexistente na fonte | 0 |
| Casos duplicados após a revisão | ≤ 5% |
| Critérios de aceite explícitos cobertos | ≥ 90% |
| Termos internos (SQL, tabela, trigger, endpoint, JSON) em casos comuns | 0 |
| Avaliação humana de naturalidade | ≥ 4/5 |

As metas são referenciais: a Fase 0 mede a linha de base antes de prometer números.

## 2. Princípios

1. **Dado primeiro, IA depois.** A IA não é a fonte da verdade; ela só organiza e redige fatos recuperados.
2. **Uma fonte, um fato.** O mesmo fato vindo da TF, do requisito e de um documento vira um único fato canônico com várias origens.
3. **Sem evidência, sem caso.** Se a intenção de cobertura não tiver fato de suporte, o resultado é “sem cobertura”, não um caso genérico.
4. **Retrieval não é resumo.** Recuperar não é pedir à IA para resumir a TF; é selecionar trechos literais e verificáveis para cada objetivo.
5. **Humano por padrão, técnico sob demanda.** O texto fala de comportamento percebido pelo usuário; detalhes de implementação ficam em uma seção opcional e recolhida.
6. **Tudo auditável.** Cada caso mostra de onde veio; cada descarte por falta de evidência é visível.
7. **Nenhum gate de segurança é removido.** Consentimento NVIDIA, RLS, sanitização e limites de contexto continuam obrigatórios.

## 3. Diagnóstico atual

| # | Problema | Evidência no código | Efeito |
| --- | --- | --- | --- |
| 1 | Casos são gerados por bloco isolado | `case-chunk-generation.ts` envia `plan.overview` (código, título, sistema e versão, até 550 caracteres) + uma parte de 4.200 caracteres; `requirements` vai vazio | O modelo não vê regras de outros blocos, critérios de aceite nem casos existentes; inventa e repete |
| 2 | Não existe recuperação | `case-source-plan.ts` divide as fontes na ordem e gera todas as partes | O modelo lê trechos arbitrários, não os fatos mais relevantes para cada objetivo |
| 3 | Proveniência é gerada e descartada | `qa-workspace.mjs` guarda “Origem na TF” como texto em `observacoes` | Não há validação de que passos/resultado existem na fonte |
| 4 | Dedupe só depois da geração | `case-chunk-generation.ts` (`caseResult`), `GeneratorPanel.tsx` (`markScenarioDuplicates`) | O prompt não sabe o que já existe; a duplicata é criada para depois ser filtrada |
| 5 | RAG existe, mas só para post longo | `GeneratorPanel.tsx`: `useSemanticContext(..., mode, needsCompactReview)`; `canSend` só exige semântica no modo post | TF longa no modo teste não usa fatos verificados |
| 6 | Revisão de caso recebe contexto fraco | `GeneratorPanel.tsx`: `lastGenerationInput.current` guarda `latest.overview` e rótulos de fontes | “Regerar este caso” pode inventar porque não vê a TF completa |
| 7 | Prompt incentiva conteúdo técnico | `prompts.mjs` (`TEST_SYSTEM`) pede tabelas, campos, triggers e seção “Validação direta no banco” | Contradiz o objetivo de linguagem humanizada |
| 8 | Dados reais da TF ficam de fora | `case-source-plan.ts` mapeia cenários existentes sem `obtido` e sem `observacoes`; no modo teste `composeFullTaskContext` recebe `support` vazio | Resultados já executados e observações não informam regressão/cobertura |
| 9 | Requisitos em rascunho entram como fato | `planScenarioSources` filtra apenas `arquivado` | Regra não aprovada pode virar caso “definitivo” |
| 10 | A mesma regra aparece em várias fontes | TF + requisito + documento + cenário existente | Repetição de informação e de casos |

O pipeline semântico atual (`semantic-context.ts`, `qa-context/facts.mjs`) já faz o mais difícil: divide a fonte, extrai citações literais e verifica cada citação no servidor. O plano reaproveita essa base em vez de criar outro mecanismo.

## 4. Arquitetura proposta

```mermaid
flowchart LR
  A[TF, cenários, requisitos, documentos, evidências] --> B[Normalização e fatos canônicos]
  B --> C[Dossiê factual com origem]
  C --> D[Planejador de cobertura]
  D --> E[Recuperação lexical por intenção]
  E --> F[Geração com contrato de evidência]
  F --> G[Validadores de grounding, dedupe e linguagem]
  G --> H[Revisão humana com fonte visível]
  H --> I[Cobertura e feedback]
  I --> D
```

### 4.1 Dossiê factual (o corpus do RAG)

Novo módulo `tf-dossier.ts` (cliente) que transforma todas as fontes em uma lista de fatos:

```ts
type TfFact = {
  id: string;                 // F-001, F-002...
  source: "TF" | "REQ" | "DOC" | "CASE" | "EVIDENCE";
  sourceId?: string;
  line?: number;              // linha no texto original, quando houver
  category: "problema"|"regra"|"aceite"|"antes"|"depois"|"excecao"|
            "permissao"|"dado"|"resultado"|"contexto";
  quote: string;              // trecho literal, verificado
  canonicalKey: string;       // normalização para unir repetições
  entities: string[];         // pedido, cliente, nota...
  numbers: string[];          // 20%, 3 dias, R$ 100...
  requirementIds: string[];   // RF-01, CA-02...
  approved: boolean;          // requisito aprovado x rascunho
};
```

Como preencher:

- **Campos estruturados da TF** (título, descrição, explicação, causa, correção, conclusão, observações): extração determinística, sem IA, um fato por afirmação relevante.
- **Cenários existentes**: título, passos, esperado, **obtido**, observações e status. O `obtido` é evidência real e hoje é omitido.
- **Requisitos**: um fato por regra/critério; `aprovado=false` para rascunhos. Rascunho não vira caso por padrão, apenas contexto marcado “a confirmar”.
- **Documentos e anexos**: reaproveitar o chunking e a extração semântica já existentes; cada `quote` é validado contra o texto original.
- **Evidências**: somente metadados textuais (resumo/descrição), nunca fingir leitura de binário.
- **Instruções do QA**: entram como **restrição de geração**, não como fato. Hoje elas são uma “fonte” comum e podem ser citadas como se fossem regra de negócio.

Regras do dossiê:

- Canonicalização por `canonicalKey` (texto normalizado + entidades + números). O mesmo fato em TF e requisito vira um fato com `origens: [TF:12, REQ:RF-01]`.
- Cobertura de fontes: toda fonte precisa contribuir com ao menos um fato ou gerar aviso explícito “fonte sem fato verificável”. Nada é omitido em silêncio.
- Limite de fatos por TF (ex.: 400) com aviso e priorização por categoria, nunca truncamento invisível.
- O dossiê é efêmero (memória da sessão), como os checkpoints atuais; não vai para `localStorage`, logs ou banco sem decisão explícita.

### 4.2 Planejador de cobertura

Novo módulo `coverage-plan.ts` que transforma fatos em **intenções de teste** antes de chamar a IA:

```ts
type CoverageTarget = {
  id: string;
  intent: string;             // "impedir exclusão de pedido com nota emitida"
  type: "principal"|"alternativo"|"negativo"|"limite"|"permissao"|
        "persistencia"|"integracao"|"regressao";
  factIds: string[];          // >= 1, senão o alvo não existe
  requirementIds: string[];
  priority: "alta"|"media"|"baixa";
  alreadyCoveredBy?: string;  // caso existente que já cobre
};
```

Derivação:

- Fluxo principal a partir dos fatos “depois/correção”.
- Cada critério de aceite/RF aprovado gera um alvo.
- Negação, exceção, limite e permissão geram alvos próprios.
- Persistência/integração só quando citadas.
- Regressão a partir de comportamento “antes” que deve continuar igual e de casos existentes.
- **Sem número mínimo de casos.** Se houver dois fatos independentes, dois casos; se houver um, um.
- Casos existentes entram como `alreadyCoveredBy`: evitam novo caso, salvo quando a TF introduz condição/limite realmente diferente.

### 4.3 Recuperação

Novo módulo `fact-retrieval.ts`:

- Índice **lexical** em memória (BM25/TF-IDF) sobre `quote + entities + requirementIds + category`.
- Boost para: ID de requisito citado no alvo, entidade do título/módulo, números e negações, categoria compatível com o tipo do alvo.
- Diversidade (MMR ou cota por fonte) para um documento longo não dominar.
- Orçamento por requisição: 8 a 12 fatos, ~1.500–2.500 tokens estimados; sempre incluir a origem (`[F-012 · TF:34]`).
- Fallback determinístico: se a recuperação falhar, usar os fatos do alvo na ordem original; nunca enviar a TF inteira sem orçamento.

**Por que não embeddings agora:** busca lexical é determinística, privada, sem novo fornecedor, sem custo e suficiente para TFs de alguns milhares de caracteres. Embeddings/pgvector ficam como evolução opcional (Fase 5), com migração, RLS e revisão de privacidade.

**Gate da Fase 5 (implementado):** stemming leve de português e grupos de sinônimos de ERP expandem apenas a consulta; os fatos armazenados continuam literais. No benchmark sintético de 38 consultas rotuladas, o recall@8 subiu de 73,5% para 100% (MRR 0,939), acima da meta de 90%.

### 4.4 Geração com contrato de evidência

O prompt de teste passa a receber:

```text
<FATOS> [F-001 · TF:12 · regra] ... </FATOS>
<ALVO> ... </ALVO>
<JA_COBERTO> ... títulos e objetivos de casos existentes ... </JA_COBERTO>
<RESTRICOES> ... instruções do QA, sem autoridade sobre fatos ... </RESTRICOES>
```

E a responder um caso por alvo, com metadados:

```markdown
## Cenário — <título orientado a comportamento>
### Cenário
...
### Passos
1. ...
### Resultado esperado
- ...
### Evidências
[F-001, F-007]
### A confirmar
...
```

Regras de aceitação:

- `Evidências` é obrigatório e só pode citar fatos do conjunto recuperado.
- O validador extrai números, entidades e nomes de tela do caso e confere contra os fatos citados. Entidade/número sem lastro → caso reprovado ou marcado “sem evidência”.
- Se o alvo não tiver fato suficiente, a IA responde `[SEM COBERTURA]`; o QA vê o alvo descoberto em vez de receber um caso inventado.
- O prompt não pede seção de banco por padrão. Quando a TF explicitamente exigir conferência de dados, a seção nasce opcional, recolhida e marcada como “conferência técnica”.
- O caso não repete a descrição da TF: cada seção tem um papel (objetivo, passos, resultado, evidência).

### 4.5 Validadores antes da revisão humana

Novo módulo `case-grounding.ts` com validações em camadas:

1. **Evidência**: IDs existem no conjunto enviado.
2. **Lastro factual**: números, entidades e rótulos de tela do caso aparecem nos fatos citados.
3. **Relevância**: similaridade lexical mínima entre caso e fatos; abaixo do limite, badge “revisar relação com a TF”.
4. **Dedupe por cobertura**: objetivo normalizado + entidade + condição/limite + polaridade do resultado. Casos com a mesma cobertura e mesma polaridade são duplicatas mesmo com texto diferente.
5. **Linguagem**: termos internos, siglas em excesso, frases longas, repetição de sentença.
6. **Cobertura**: cada alvo mapeia para no máximo um caso, salvo condição/limite distinto; fatos sem alvo aparecem como lacuna.

Nada é apagado em silêncio: o caso problemático fica visível, desmarcado por padrão, com motivo e ação “revisar”, “manter mesmo assim” ou “descartar”.

### 4.6 Revisão e feedback

- Cada card mostra chips de origem: `TF:34`, `RF-02`, `Caso existente 3`.
- Um painel de cobertura mostra fatos cobertos, lacunas e duplicatas.
- “Regerar este caso” usa o **dossiê e os fatos do caso**, não o overview de 550 caracteres.
- Decisões humanas (manter, descartar, editar) podem alimentar, na sessão, o ledger de cobertura para as próximas gerações. Sem treinar modelo e sem persistir prompts.

## 5. Humanização

### 5.1 Guia de estilo

- Voz ativa, frase curta, uma ação por passo.
- Título descreve o comportamento (“Impedir exclusão de pedido com nota emitida”), nunca “Cenário 01” ou “Validar funcionalidade”.
- Passos usam a linguagem da tela: “Acesse **Vendas >> Pedidos**”, “Selecione o pedido”, “Confirme”.
- Resultado esperado descreve o que o usuário vê: “O sistema exibe...”, “O pedido permanece...”.
- Nada de SQL, tabela, trigger, endpoint, JSON, nome de classe ou log no corpo do caso.
- Detalhe técnico só quando a TF pedir explicitamente; nesse caso, seção separada e opcional.
- Não repetir a mesma regra no objetivo, nos passos e no resultado. Cada seção avança a informação.
- Não usar “testar”/“validar” como resultado esperado; isso é objetivo, não comportamento.
- Posts: “antes/depois” em prosa, sem jargão, sem repetir a justificativa no meio do comportamento.

### 5.2 Prompt v2

Reescrever `TEST_SYSTEM` e ajustar `POST_SYSTEM` com:

- papel: “analista de QA que escreve para uma pessoa executar”, não “manual técnico”;
- contrato de evidência e `[SEM COBERTURA]`;
- proibição explícita de fatos ausentes;
- guia de estilo acima;
- remoção da exigência de seção de banco e de nomes técnicos entre crases;
- regra de não repetição entre seções.

### 5.3 Linter de linguagem

Novo `language-check.ts`:

- Lista de termos internos proibidos por padrão (`select`, `insert`, `trigger`, `payload`, `endpoint`, `json`, `stack trace`, nomes de tabela).
- Métricas: palavras por frase, densidade de siglas, repetição de sentenças, uso de caixa alta.
- Resultado é aviso acionável, não reescrita automática. O QA decide.

### 5.4 Tons (opcional)

Presets de tom para post: `direto`, `didático`, `executivo`. O tom muda vocabulário e tamanho, nunca fatos, números ou permissões.

## 6. Mudanças por arquivo

| Arquivo | Mudança |
| --- | --- |
| `frontend/src/features/generators/tf-dossier.ts` (novo) | Fatos canônicos de todas as fontes, com origem e cobertura |
| `frontend/src/features/generators/coverage-plan.ts` (novo) | Alvos de cobertura derivados dos fatos |
| `frontend/src/features/generators/fact-retrieval.ts` (novo) | Índice lexical, ranking e orçamento por alvo |
| `frontend/src/features/generators/case-grounding.ts` (novo) | Evidência, lastro, relevância e dedupe por cobertura |
| `frontend/src/features/generators/language-check.ts` (novo) | Linter de linguagem humanizada |
| `frontend/src/features/generators/case-source-plan.ts` | Incluir `obtido`/`observacoes`; separar fatos de restrições; marcar rascunhos |
| `frontend/src/features/generators/case-chunk-generation.ts` | Gerar por alvo com fatos recuperados; validar evidência; ledger de casos existentes |
| `frontend/src/features/generators/GeneratorPanel.tsx` | Chips de origem, cobertura, avisos; corrigir contexto de revisão |
| `frontend/src/features/generators/semantic-context.ts` | Expor fatos verificados como corpus do dossiê, não só digest |
| `frontend/src/features/generators/semantic-service.ts` | Reutilizar extração para teste quando a fonte for longa |
| `frontend/src/lib/legacy/qa-workspace.mjs` | Parser tolerante a `Evidências`; dedupe por cobertura; espelho raiz idêntico |
| `supabase/functions/qa-generators/prompts.mjs` | Prompt v2 humanizado e grounded |
| `supabase/functions/qa-revisions/revision.mjs` | Revisão com fatos e evidências, não only overview |
| `frontend/src/styles.css` | Badges de evidência/cobertura e estado “sem lastro” |
| `docs/PLANO_IA_CONTEXTO_RAG.md` | Este plano |
| `docs/AVALIACAO_HUMANA_RAG.md` | Protocolo manual do gate de naturalidade ≥ 4/5 |

Sem migração de banco na primeira fase. A origem continua em `observacoes`; se a fase 3 exigir estrutura, avaliar `evidencias jsonb` em `qa_cenarios` com RLS, mantendo `origem_geracao`/`origem_item` existentes.

## 7. Fases de entrega

### Fase 0 — Linha de base e conjunto dourado

- 12 a 20 TFs de fixtures: curta, longa, multifonte, requisito em rascunho, permissão, limite, integração e caso já existente.
- Medir: casos por TF, duplicatas, casos sem fato, termos técnicos, cobertura de critérios.
- Nenhuma mudança de comportamento.

**Aceite:** relatório de linha de base versionado em `docs/` ou comentário de PR; suíte atual verde.

### Fase 1 — Dossiê + contrato de evidência + prompt humanizado

- `tf-dossier.ts`, `case-grounding.ts`, chips de origem e parser de `Evidências`.
- Casos existentes e requisitos aprovados no ledger de cada requisição.
- Corrigir `lastGenerationInput` para carregar dossiê/fatos na revisão.
- Prompt v2 sem exigência técnica.

**Aceite:** 100% dos casos gerados com evidência; 0 casos com número/entidade sem lastro no conjunto dourado; nenhum caso técnico por padrão; testes atuais verdes.

### Fase 2 — Cobertura + retrieval lexical

- `coverage-plan.ts`, `fact-retrieval.ts`; geração por alvo em vez de parte.
- Fallback para o chunking atual quando o dossiê falhar.
- Painel de cobertura e lacunas.

**Aceite:** cada alvo com fato; duplicatas ≤ 5% após revisão; recall ≥ 90% dos critérios de aceite; latência/cota não pior que a linha de base.

### Fase 3 — Semântica no modo teste

- Ativar extração verificada para fontes longas no modo teste, com consentimento já existente.
- Unir fatos determinísticos + semânticos no dossiê.
- Avisos de fonte sem fato e de bloco não analisado.

**Aceite:** TF longa mantém cobertura; nenhuma citação sem verificação; falha semântica não bloqueia o uso de fatos determinísticos.

### Fase 4 — Humanização e posts

- Linter de linguagem, presets de tom, ajuste do prompt de post.
- Verificação de repetição entre seções do post.

**Aceite:** densidade técnica dentro do limite; avaliação humana ≥ 4/5; nenhum fato novo introduzido pelo tom.

**Implementação:** `language-check.ts` mede termos internos, frases longas, siglas, caixa alta e repetição entre seções; `ai-presets.ts` oferece os tons `direto`, `didático` e `executivo`; o painel de post mostra os avisos sem bloquear o salvamento; o prompt de post recebeu o guia de estilo humano. A avaliação humana ≥ 4/5 continua sendo um gate manual e não é simulada por teste automatizado: o procedimento, a rubrica de cinco critérios e a regra de aprovação estão em `docs/AVALIACAO_HUMANA_RAG.md`.

### Fase 5 — Opcional: embeddings

- Só se a busca lexical não atingir recall em TFs com muita sinonímia.
- pgvector no Supabase com RLS, embeddings gerados por provedor aprovado e opt-in explícito.

**Gate executado em dezembro de 2026:** benchmark sintético com 28 regras de ERP e 38 consultas parafraseadas (28 rotuladas + 10 paráfrases de robustez). A busca lexical pura obteve recall@8 de 73,5%; com stemming leve e grupos de sinônimos de ERP, 100% (MRR 0,939). Decisão: não introduzir embeddings/pgvector agora. A Fase 5 permanece opcional e deve ser reaberta somente se TFs reais mostrarem recall abaixo de 90% ou sinonímia que os grupos não cubram.

## 8. Critérios de aceite transversais

- Nenhum gate de consentimento NVIDIA removido.
- Nenhuma fonte descartada em silêncio: omissão sempre visível.
- Nenhum caso salvo automaticamente; revisão humana continua obrigatória.
- `qa-workspace.mjs` e o espelho da raiz permanecem idênticos.
- Testes: unitários para dossiê, retrieval, grounding, cobertura e linter; E2E para gerar, ver evidência, corrigir, deduplicar e anexar.
- Regressão: a suíte existente continua verde (75 arquivos / 402 testes no fechamento da Fase 5).

## 9. Riscos e mitigação

| Risco | Mitigação |
| --- | --- |
| Retrieval esquecer um fato relevante | Cota por fonte, cobertura de tópicos e aviso de lacuna; fallback para fatos do alvo |
| Filtro de evidência reduzir demais a cobertura | Alvos derivados de critérios explícitos; ação “gerar a partir deste fato” |
| Busca lexical falhar em sinônimos | Stemming leve e grupos de sinônimos de ERP; embeddings só se o gate de recall falhar em TFs reais |
| Custo/cota aumentar | Menos requisições por duplicata; orçamento por alvo; cache em memória por fonte |
| Prompt mais rígido piorar a naturalidade | Guia de estilo + linter + avaliação humana; separar fatos de redação |
| Requisito em rascunho virar verdade | `approved=false`, aviso “a confirmar”, exclusão do padrão |
| Dados sensíveis em novo índice | Índice em memória, sem persistência; sanitização atual mantida |
| Revisão humana confiar demais na IA | Evidência sempre visível e caso sem lastro desmarcado por padrão |

## 10. Fora de escopo

- Trocar a NVIDIA ou contratar novo provedor.
- Fine-tuning ou treinamento com dados de clientes.
- Aprovação automática de casos ou resultados.
- Persistir prompts, citações ou embeddings sem revisão de privacidade.
- Alterar RLS, Auth ou políticas de acesso.

## 11. Decisões pendentes

1. Busca lexical primeiro ou embeddings desde o início? Decidido: lexical reforçada com stemming e sinônimos; embeddings só se o gate de recall falhar em TFs reais.
2. Ativar a extração semântica no modo teste automaticamente a partir de qual tamanho? Recomendação: quando a fonte passar do orçamento atual (30k/20k) ou houver mais de 3 fontes.
3. Guardar evidências em `observacoes` ou em coluna `jsonb`? Recomendação: `observacoes` na Fase 1; coluna só se a UI precisar filtrar.
4. Presets de tom entram na Fase 4 ou ficam fora? Recomendação: Fase 4, depois do grounding.
