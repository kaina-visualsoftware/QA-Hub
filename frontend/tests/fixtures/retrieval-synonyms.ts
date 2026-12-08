import type {TfFact} from "../../src/features/generators/tf-dossier";

/** Synthetic, labeled retrieval benchmark for the Phase 5 decision gate.
 *
 * The quotes use everyday ERP language; the queries paraphrase the same rule
 * with common synonyms and inflections. Labels are explicit so recall is
 * reproducible. This is not production data and does not claim NVIDIA quality:
 * it only answers whether lexical retrieval needs embeddings to find a fact
 * whose wording changed.
 */
export type RetrievalCase={
  id:string;
  query:string;
  relevant:string[];
};

const fact=(id:string,quote:string,category="regra"):TfFact=>({
  id,source:"TF",sourceId:"task",line:Number(id.replace(/\D/g,"")),
  category,quote,canonicalKey:quote.toLowerCase(),entities:[],numbers:[],
  requirementIds:[],approved:true,
  origins:[{source:"TF",sourceId:"task",label:"TF",line:1}]
});

export const retrievalFacts:TfFact[]=[
  fact("F-01","O sistema impede a exclusão de pedidos que já possuem nota fiscal autorizada."),
  fact("F-02","A devolução de valores deve ser feita em até 5 dias úteis após a confirmação do cancelamento."),
  fact("F-03","Somente usuários com o papel Gerente podem aprovar descontos acima de 10%.","permissao"),
  fact("F-04","O cadastro de clientes exige CPF ou CNPJ válido e endereço completo."),
  fact("F-05","O relatório de vendas pode ser exportado em CSV e PDF."),
  fact("F-06","Pedidos com status Em separação não podem ser editados."),
  fact("F-07","O sistema envia um e-mail de confirmação após a conclusão da compra."),
  fact("F-08","A senha deve ter no mínimo 8 caracteres, incluindo letras e números."),
  fact("F-09","O estoque é atualizado automaticamente quando a venda é faturada."),
  fact("F-10","O cancelamento de nota fiscal é permitido apenas no mesmo dia da emissão."),
  fact("F-11","O cliente pode acompanhar o status do pedido pela área Meus Pedidos."),
  fact("F-12","A integração com o ERP envia os títulos financeiros a cada 15 minutos."),
  fact("F-13","Pedidos com mais de 30 itens exigem aprovação do supervisor.","limite"),
  fact("F-14","O desconto máximo permitido para o perfil Vendedor é de 5%.","limite"),
  fact("F-15","O sistema bloqueia o cadastro de cliente com e-mail duplicado.","excecao"),
  fact("F-16","A nota fiscal cancelada permanece disponível para consulta no histórico."),
  fact("F-17","O boleto vencido pode ser reemitido com acréscimo de multa e juros."),
  fact("F-18","O pedido cancelado libera automaticamente a reserva de estoque."),
  fact("F-19","O acesso ao módulo Financeiro exige a permissão Financeiro.Consultar.","permissao"),
  fact("F-20","O prazo de entrega é recalculado quando o endereço do cliente é alterado."),
  fact("F-21","O sistema registra no histórico quem alterou o pedido e a data da alteração."),
  fact("F-22","Clientes bloqueados não podem finalizar novas compras.","excecao"),
  fact("F-23","O envio de notificações ocorre somente para pedidos com status Aprovado."),
  fact("F-24","A exclusão de um item do pedido recalcula o total e o frete."),
  fact("F-25","O módulo de relatórios permite filtrar vendas por período e por vendedor."),
  fact("F-26","A confirmação de pagamento altera o status do pedido para Em separação."),
  fact("F-27","O sistema não permite aprovar pedido com crédito bloqueado.","excecao"),
  fact("F-28","O comprovante de entrega é anexado automaticamente ao pedido.")
];

export const retrievalCases:RetrievalCase[]=[
  {id:"R-01",query:"impedir cancelamento de venda faturada",
   relevant:["F-01","F-10","F-16"]},
  {id:"R-02",query:"prazo para estorno financeiro após desistência",
   relevant:["F-02"]},
  {id:"R-03",query:"permissão de supervisor para liberar abatimento",
   relevant:["F-03","F-14"]},
  {id:"R-04",query:"validação do documento fiscal do comprador",
   relevant:["F-04"]},
  {id:"R-05",query:"baixar planilha de faturamento",
   relevant:["F-05"]},
  {id:"R-06",query:"alteração de venda em picking",
   relevant:["F-06"]},
  {id:"R-07",query:"notificação por correio eletrônico depois de finalizar a compra",
   relevant:["F-07","F-23"]},
  {id:"R-08",query:"requisito de complexidade da credencial",
   relevant:["F-08"]},
  {id:"R-09",query:"baixa de mercadoria após emissão da nota",
   relevant:["F-09"]},
  {id:"R-10",query:"estorno de documento fiscal no mesmo dia",
   relevant:["F-10","F-16"]},
  {id:"R-11",query:"consultar andamento da compra no portal",
   relevant:["F-11"]},
  {id:"R-12",query:"sincronização de contas a receber com sistema externo",
   relevant:["F-12"]},
  {id:"R-13",query:"venda com muitos itens precisa de autorização",
   relevant:["F-13"]},
  {id:"R-14",query:"limite de abatimento para vendedor",
   relevant:["F-14"]},
  {id:"R-15",query:"impedir cadastro com correio eletrônico repetido",
   relevant:["F-15"]},
  {id:"R-16",query:"consultar documento fiscal cancelado",
   relevant:["F-16"]},
  {id:"R-17",query:"segunda via de cobrança vencida com encargos",
   relevant:["F-17"]},
  {id:"R-18",query:"reserva de produto liberada após cancelamento",
   relevant:["F-18"]},
  {id:"R-19",query:"autorização para acessar o setor financeiro",
   relevant:["F-19"]},
  {id:"R-20",query:"recalcular prazo de entrega ao mudar endereço",
   relevant:["F-20"]},
  {id:"R-21",query:"rastrear quem mudou o pedido",
   relevant:["F-21"]},
  {id:"R-22",query:"cliente impedido de comprar",
   relevant:["F-22"]},
  {id:"R-23",query:"notificação apenas para pedido aprovado",
   relevant:["F-23"]},
  {id:"R-24",query:"excluir item e atualizar total",
   relevant:["F-24"]},
  {id:"R-25",query:"filtrar vendas por período e vendedor",
   relevant:["F-25"]},
  {id:"R-26",query:"pagamento confirmado muda status",
   relevant:["F-26"]},
  {id:"R-27",query:"bloqueio de crédito impede aprovação",
   relevant:["F-27"]},
  {id:"R-28",query:"comprovante de entrega anexado",
   relevant:["F-28"]}
];

/** Additional paraphrases used only as a robustness check. They are kept
 * separate from the labeled set so a future dictionary change cannot quietly
 * tune the same sentences twice. */
export const retrievalParaphrases:RetrievalCase[]=[
  {id:"H-01",query:"proibir anulação de compra com documento fiscal emitido",
   relevant:["F-01","F-10","F-16"]},
  {id:"H-02",query:"reembolso em cinco dias depois do cancelamento",
   relevant:["F-02"]},
  {id:"H-03",query:"checar CPF do consumidor no cadastro",
   relevant:["F-04"]},
  {id:"H-04",query:"alerta por e-mail ao concluir a aquisição",
   relevant:["F-07"]},
  {id:"H-05",query:"teto de desconto do vendedor",
   relevant:["F-14"]},
  {id:"H-06",query:"estoque volta após cancelar pedido",
   relevant:["F-18"]},
  {id:"H-07",query:"liberar entrada no financeiro",
   relevant:["F-19"]},
  {id:"H-08",query:"auditar alterações do pedido",
   relevant:["F-21"]},
  {id:"H-09",query:"recibo de entrega em anexo",
   relevant:["F-28"]},
  {id:"H-10",query:"status muda quando o pagamento é aprovado",
   relevant:["F-26"]}
];
