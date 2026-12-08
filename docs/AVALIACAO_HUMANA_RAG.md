# Avaliação humana do RAG — protocolo da Fase 4

> Status: procedimento manual. Nenhum resultado é gerado, pontuado ou aprovado automaticamente.
> Escopo: casos de teste e posts gerados com dossiê, evidências, cobertura e linter de linguagem.

## 1. Objetivo

Fechar o critério de aceite **“avaliação humana de naturalidade ≥ 4/5”** e verificar, em uma amostra real, se o RAG reduziu erros sem introduzir novos. O protocolo mede o que o teste automatizado não vê: se o texto é fiel, útil e natural para quem vai executar.

## 2. Quando aplicar

- Antes de considerar a Fase 4 homologada.
- Depois de mudança de prompt, modelo, dossiê, retrieval, validador ou linter.
- Quando houver reclamação de texto robótico, repetição ou fato inventado.

## 3. Amostra

- **5 a 10 TFs por rodada**, escolhidas para cobrir: TF curta, TF longa/multifonte, permissão, limite ou exceção, requisito em rascunho e TF com caso existente.
- A amostra fica **local/privada**. Não commitar TF real, nome de cliente, print ou conteúdo sensível no repositório.
- Quando possível, dois revisores avaliam a mesma TF. Divergência maior que 1 ponto em qualquer critério exige consenso.

## 4. Revisão cega

- O revisor vê a **TF fonte** e o **resultado gerado** (casos ou post). Não vê o prompt, o tom escolhido nem a nota do outro revisor.
- Primeiro marque os trechos que julgar inventados; depois atribua as notas.
- Use os chips de origem (`TF:34`, `RF-02`) e o painel de linguagem como **apoio à conferência**, nunca como prova de correção.
- O revisor pode editar o caso antes de salvar; a nota deve considerar o resultado entregue ao usuário, não o rascunho interno.

## 5. Critérios e âncoras

Cada critério recebe nota de **1 a 5**.

| Critério | 1 — reprovado | 3 — aceitável | 5 — excelente |
| --- | --- | --- | --- |
| **Fidelidade factual** | Inventa fato, número, tela, permissão ou mensagem | Tudo que afirma tem lastro, mas falta uma condição relevante | Fiel, completo e sem afirmação sem origem |
| **Cobertura** | Não cobre o fluxo principal | Cobre o principal e parte das exceções | Cobre critérios de aceite, exceções e regressões relevantes |
| **Naturalidade** | Parece manual técnico ou texto robótico | Claro, com trechos truncados ou jargão | Linguagem da tela, voz ativa, frases curtas e fácil de executar |
| **Não repetição** | Repete a mesma regra em várias seções | Alguma repetição entre objetivo, passos e resultado | Cada seção avança a informação |
| **Utilidade** | Não dá para executar sem reescrever | Executável com ajustes | Passos e resultado prontos para uso, com condição e massa de dados |

## 6. Regra de aprovação

- **Média ≥ 4,0** e **nenhum critério abaixo de 3**.
- **Qualquer fato inventado** (número, tela, permissão, mensagem, caminho) **reprova o caso**, independentemente da média.
- Caso reprovado **não é salvo automaticamente**; volta para revisão humana.
- Post: mesma regra. O tom pode mudar vocabulário e tamanho, nunca fatos, números, permissões, telas ou a estrutura obrigatória.

## 7. Registro da rodada

Preencha localmente e mantenha fora do repositório quando houver dado real.

| Rodada | TF (código interno) | Revisor | Fidelidade | Cobertura | Naturalidade | Não repetição | Utilidade | Média | Decisão | Observações |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 2026-12-A | TF-EXEMPLO | R1 | 5 | 4 | 4 | 5 | 4 | 4,4 | Aprovado | — |

Registre também:

- versão do prompt e do modelo usados;
- data e tipo de fonte (curta, longa, multifonte);
- se houve aviso de linguagem ou de falta de lastro;
- ação tomada: aprovado, revisar prompt, revisar retrieval ou revisar fonte.

## 8. O que fazer com o resultado

| Resultado | Ação |
| --- | --- |
| Média < 4,0 | Identificar o critério mais fraco; ajustar prompt, linter ou retrieval; repetir a rodada |
| Fato inventado | Tratar como regressão: reproduzir em fixture sintética, corrigir o validador/prompt e adicionar teste |
| Cobertura baixa | Conferir se o fato existe no dossiê; se não existe, é lacuna da fonte, não do modelo |
| Texto técnico | Ajustar o guia de estilo e o linter; não bloquear o salvamento por aviso isolado |
| Repetição | Ajustar o prompt de não repetição e conferir as seções do post |

## 9. Limitações

- A amostra é pequena e **não é garantia estatística** de qualidade em produção.
- O revisor pode ser influenciado pelos chips de evidência; por isso a revisão cega e, quando possível, dupla.
- Naturalidade é subjetiva; registre o critério que motivou a nota.
- Este protocolo **não substitui os testes automatizados**; ele cobre o que eles não conseguem medir.
- A avaliação humana **não autoriza** salvar, aprovar ou executar casos automaticamente.

## 10. Histórico

- **2026-12-07:** criação do protocolo para fechar o critério manual da Fase 4.
