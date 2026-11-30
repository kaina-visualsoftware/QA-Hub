import {describe,expect,it} from "vitest";
import {formatGeneratedCaseForCopy} from "../src/lib/legacy/qa-workspace.mjs";

describe("cópia estruturada de casos de teste",()=>{
  it("formata o título, renumera passos e preserva subitens e continuações",()=>{
    const result=formatGeneratedCaseForCopy({
      titulo:"Cadastro com dados válidos",
      passos:"1. Abrir a tela de cadastro\n   - Informar o nome\n   Confirmar que o campo foi preenchido\n2) Salvar o cadastro",
      esperado:"O cadastro é salvo e exibido na listagem."
    },3);
    expect(result).toBe([
      "CENÁRIO 03 - Cadastro com dados válidos",
      "",
      "Passos",
      "1. Abrir a tela de cadastro",
      "   - Informar o nome",
      "   Confirmar que o campo foi preenchido",
      "2. Salvar o cadastro",
      "",
      "Resultado esperado",
      "O cadastro é salvo e exibido na listagem."
    ].join("\n"));
  });
  it("usa dois dígitos e numera um passo sem marcador",()=>{
    const result=formatGeneratedCaseForCopy({
      titulo:"Consulta",
      passos:"Consultar o registro",
      esperado:"O registro é apresentado."
    },1);
    expect(result).toContain("CENÁRIO 01 - Consulta");
    expect(result).toContain("1. Consultar o registro");
  });
});
