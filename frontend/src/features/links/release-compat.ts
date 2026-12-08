import {normalizeTaskVersion,TASK_VERSION_PATTERN} from "../../lib/task-version";

/** One compatibility line stored in qa_release_lista_itens: "Sistema 00.00.00.0000". */
export type ReleaseCompatEntry={sistema:string;versao:string};
const SYSTEM_LIMIT=60;

export function normalizeReleaseSystem(value:string){
 if(/[\r\n]/.test(value))throw Error("Informe o sistema em uma única linha.");
 const cleaned=value.replace(/\s+/g," ").trim();
 if(cleaned.length<2||cleaned.length>SYSTEM_LIMIT)
  throw Error(`Informe o sistema com 2 a ${SYSTEM_LIMIT} caracteres.`);
 if(!/[A-Za-zÀ-ÖØ-öø-ÿ]/.test(cleaned))
  throw Error("Informe o nome do sistema.");
 return cleaned;
}

export function isReleaseCompatVersion(value:string){
 return TASK_VERSION_PATTERN.test(normalizeTaskVersion(value));
}

/** The app stores the exact line the release reviewer already understands. */
export function formatReleaseCompat(sistema:string,versao:string){
 const name=normalizeReleaseSystem(sistema);
 const version=normalizeTaskVersion(versao);
 if(!TASK_VERSION_PATTERN.test(version))
  throw Error("Informe a versão no formato 00.00.00.0000.");
 return `${name} ${version}`;
}

export function parseReleaseCompat(value:string):ReleaseCompatEntry|null{
 const match=value.trim().match(/^(.*?)\s+(\d{2}\.\d{2}\.\d{2}\.\d{4})$/);
 if(!match||!match[1].trim())return null;
 return {sistema:match[1].trim(),versao:match[2]};
}
