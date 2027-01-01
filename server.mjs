import http from "node:http";
import https from "node:https";
import fs from "node:fs";
import zlib from "node:zlib";
import forge from "node-forge";
import { SignedXml } from "xml-crypto";

const PORT = Number(process.env.PORT || 3000);
const PFX_PATH = process.env.PFX_PATH || "./cert.pfx";
const CLIENTES_PATH = "./clientes.json";
const CLIENTES_EXAMPLE_PATH = "./clientes.example.json";
const PFX_PASSWORD = process.env.PFX_PASSWORD || "";
const CNPJ = (process.env.CNPJ || "").replace(/\D/g, "");
const C_LOC_EMI = (process.env.C_LOC_EMI || "3550308").replace(/\D/g, "");
const SERIE = String(process.env.SERIE || "00001").padStart(5, "0");
const C_TRIB_NAC = process.env.C_TRIB_NAC || "010701";
const C_NBS = process.env.C_NBS || "115013000";
const P_TOT_TRIB_SN = process.env.P_TOT_TRIB_SN || "3.05";

function requireCnpj() {
  if (!/^\d{14}$/.test(CNPJ)) {
    throw new Error("Configure a variavel de ambiente CNPJ com os 14 digitos do prestador (ex: CNPJ=00000000000000 npm start).");
  }
  return CNPJ;
}

function makeDpsId(numeroDps) {
  const cnpj = requireCnpj();
  const nDpsPadded = String(numeroDps).padStart(15, "0");
  return `DPS${C_LOC_EMI}2${cnpj}${SERIE}${nDpsPadded}`;
}

function getSefinHost(prod) {
  return prod ? "sefin.nfse.gov.br" : "sefin.producaorestrita.nfse.gov.br";
}

function getAdnHost(prod) {
  return prod ? "adn.nfse.gov.br" : "adn.producaorestrita.nfse.gov.br";
}

function loadClientes() {
  if (!fs.existsSync(CLIENTES_PATH)) {
    const seed = fs.existsSync(CLIENTES_EXAMPLE_PATH)
      ? fs.readFileSync(CLIENTES_EXAMPLE_PATH, "utf-8")
      : "{}";
    fs.writeFileSync(CLIENTES_PATH, seed, "utf-8");
    return JSON.parse(seed);
  }
  return JSON.parse(fs.readFileSync(CLIENTES_PATH, "utf-8"));
}

function saveClientes(clientes) {
  fs.writeFileSync(CLIENTES_PATH, JSON.stringify(clientes, null, 2), "utf-8");
}

function normalizeClienteId(id) {
  return String(id || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
}

function validateClientePayload(raw) {
  const required = ["xNome", "xLgr", "nro", "xBairro", "cEndPost", "xCidade", "xEstProvReg", "xDescServ"];
  const clean = {};
  for (const field of required) {
    const val = String(raw?.[field] ?? "").trim();
    if (!val) throw new Error(`Campo obrigatorio ausente: ${field}`);
    clean[field] = val;
  }
  clean.xCpl = String(raw?.xCpl ?? "").trim();
  const cPais = String(raw?.cPais ?? "US").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(cPais)) {
    throw new Error("cPais deve ter 2 letras (ex: US, CA, GB).");
  }
  clean.cPais = cPais;
  return clean;
}

function escapeXml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", chunk => (raw += chunk));
    req.on("end", () => {
      try { resolve(raw ? JSON.parse(raw) : {}); }
      catch { reject(new Error("JSON invalido.")); }
    });
    req.on("error", reject);
  });
}

function loadCertAndKey(pfxBuffer, password) {
  const asn1 = forge.asn1.fromDer(pfxBuffer.toString("binary"));
  const p12 = forge.pkcs12.pkcs12FromAsn1(asn1, password);
  const keyBag = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag]?.[0];
  const certBag = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag]?.[0];
  if (!keyBag?.key || !certBag?.cert) {
    throw new Error("Nao foi possivel extrair chave/certificado do cert.pfx. Confira a senha.");
  }
  return {
    privateKeyPem: forge.pki.privateKeyToPem(keyBag.key),
    certificatePem: forge.pki.certificateToPem(certBag.cert)
  };
}

function buildDpsXml({ cliente, valor, competencia, numeroDps, prod }) {
  const cnpj = requireCnpj();
  const clientes = loadClientes();
  const c = clientes[cliente];
  if (!c) throw new Error(`Cliente desconhecido: ${cliente}`);
  const tpAmb = prod ? "1" : "2";
  const serie = SERIE;
  const id = makeDpsId(numeroDps);
  const dhEmi = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 19) + "-03:00";

  // Leiaute por ambiente: a producao restrita (homologacao) ja migrou para 1.02
  // (NT 009); a producao real ainda esta no leiaute anterior (1.00) e recusa 1.02.
  // Quando a producao real migrar para 1.02, troque o "1.00" abaixo por "1.02".
  const versao = prod ? "1.00" : "1.02";
  const v102 = versao === "1.02";
  const cPais = escapeXml(c.cPais || "US");
  const xDescServ = escapeXml(c.xDescServ);
  const xCplTag = c.xCpl ? `\n        <xCpl>${escapeXml(c.xCpl)}</xCpl>` : "";
  const finNFSeTag = v102 ? "\n    <finNFSe>0</finNFSe>" : "";
  const indDestTag = v102 ? "\n    <indDest>0</indDest>" : "";
  const cServBlock = v102
    ? `<cTribNac>${escapeXml(C_TRIB_NAC)}</cTribNac>
        <cNBS>${escapeXml(C_NBS)}</cNBS>
        <xDescServ>${xDescServ}</xDescServ>`
    : `<cTribNac>${escapeXml(C_TRIB_NAC)}</cTribNac>
        <xDescServ>${xDescServ}</xDescServ>
        <cNBS>${escapeXml(C_NBS)}</cNBS>`;
  const vServMoedaTag = v102 ? "" : `\n        <vServMoeda>${valor}</vServMoeda>`;

  return {
    id,
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<DPS xmlns="http://www.sped.fazenda.gov.br/nfse" versao="${versao}">
  <infDPS Id="${id}">
    <tpAmb>${tpAmb}</tpAmb>
    <dhEmi>${dhEmi}</dhEmi>
    <verAplic>1.00</verAplic>
    <serie>${serie}</serie>
    <nDPS>${numeroDps}</nDPS>
    <dCompet>${competencia}</dCompet>
    <tpEmit>1</tpEmit>${finNFSeTag}
    <cLocEmi>${C_LOC_EMI}</cLocEmi>
    <prest>
      <CNPJ>${cnpj}</CNPJ>
      <regTrib>
        <opSimpNac>3</opSimpNac>
        <regApTribSN>1</regApTribSN>
        <regEspTrib>0</regEspTrib>
      </regTrib>
    </prest>
    <toma>
      <cNaoNIF>1</cNaoNIF>
      <xNome>${escapeXml(c.xNome)}</xNome>
      <end>
        <endExt>
          <cPais>${cPais}</cPais>
          <cEndPost>${escapeXml(c.cEndPost)}</cEndPost>
          <xCidade>${escapeXml(c.xCidade)}</xCidade>
          <xEstProvReg>${escapeXml(c.xEstProvReg)}</xEstProvReg>
        </endExt>
        <xLgr>${escapeXml(c.xLgr)}</xLgr>
        <nro>${escapeXml(c.nro)}</nro>${xCplTag}
        <xBairro>${escapeXml(c.xBairro)}</xBairro>
      </end>
    </toma>${indDestTag}
    <serv>
      <locPrest>
        <cPaisPrestacao>${cPais}</cPaisPrestacao>
      </locPrest>
      <cServ>
        ${cServBlock}
      </cServ>
      <comExt>
        <mdPrestacao>1</mdPrestacao>
        <vincPrest>0</vincPrest>
        <tpMoeda>790</tpMoeda>${vServMoedaTag}
        <mecAFComexP>01</mecAFComexP>
        <mecAFComexT>01</mecAFComexT>
        <movTempBens>1</movTempBens>
        <mdic>0</mdic>
      </comExt>
    </serv>
    <valores>
      <vServPrest>
        <vServ>${valor}</vServ>
      </vServPrest>
      <trib>
        <tribMun>
          <tribISSQN>3</tribISSQN>
          <tpRetISSQN>1</tpRetISSQN>
        </tribMun>
        <totTrib>
          <pTotTribSN>${escapeXml(P_TOT_TRIB_SN)}</pTotTribSN>
        </totTrib>
      </trib>
    </valores>
  </infDPS>
</DPS>`
  };
}

function loadPfx() {
  if (!fs.existsSync(PFX_PATH)) {
    throw new Error(`Arquivo ${PFX_PATH} nao encontrado. Defina PFX_PATH ou coloque cert.pfx na raiz do projeto.`);
  }
  return fs.readFileSync(PFX_PATH);
}

function mtlsRequest({ hostname, path, method = "GET", body = null, pfxBuffer, timeout = 30000 }) {
  return new Promise((resolve, reject) => {
    const headers = {};
    if (body !== null) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = Buffer.byteLength(body);
    }

    const req = https.request({
      hostname,
      path,
      method,
      pfx: pfxBuffer,
      passphrase: PFX_PASSWORD,
      timeout,
      headers
    }, (res) => {
      let data = "";
      res.on("data", chunk => (data += chunk));
      res.on("end", () => {
        try { resolve({ status: res.statusCode, data: JSON.parse(data) }); }
        catch { resolve({ status: res.statusCode, data }); }
      });
    });

    req.on("timeout", () => req.destroy(new Error("Timeout: o servidor da NFS-e nao respondeu em 30s (possivel instabilidade ou endpoint fora do ar).")));
    req.on("error", reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

function sendToSefin(signedXml, pfxBuffer, prod) {
  const gzBase64 = zlib.gzipSync(Buffer.from(signedXml, "utf-8")).toString("base64");
  const body = JSON.stringify({ dpsXmlGZipB64: gzBase64 });
  return mtlsRequest({
    hostname: getSefinHost(prod),
    path: "/SefinNacional/nfse",
    method: "POST",
    body,
    pfxBuffer
  });
}

function consultarDps(numeroDps, pfxBuffer, prod) {
  const id = makeDpsId(numeroDps);
  return mtlsRequest({
    hostname: getSefinHost(prod),
    path: `/SefinNacional/dps/${encodeURIComponent(id)}`,
    method: "GET",
    pfxBuffer
  });
}

function consultarNfse(chaveAcesso, pfxBuffer, prod) {
  return mtlsRequest({
    hostname: getSefinHost(prod),
    path: `/SefinNacional/nfse/${encodeURIComponent(chaveAcesso)}`,
    method: "GET",
    pfxBuffer
  });
}

function formatCnpjCpf(doc) {
  const d = String(doc || "").replace(/\D/g, "");
  if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
  if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
  return doc || "—";
}

function formatMoneyBr(v) {
  const n = Number(v || 0);
  return n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatDateTimeBr(iso) {
  if (!iso) return "—";
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2}))?/);
  if (!m) return String(iso);
  return m[4] ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}:${m[6]}` : `${m[3]}/${m[2]}/${m[1]}`;
}

function parseFullNfse(xml, chaveAcesso) {
  const emitBlock = extractBlock(xml, "emit");
  const prestBlock = extractBlock(xml, "prest");
  const tomaBlock = extractBlock(xml, "toma");
  const endEmit = extractBlock(emitBlock, "enderNac") || extractBlock(prestBlock, "end");
  const endToma = extractBlock(tomaBlock, "end");
  const endExtToma = extractBlock(endToma, "endExt");
  const servBlock = extractBlock(xml, "serv");
  const cServBlock = extractBlock(servBlock, "cServ");
  const locPrestBlock = extractBlock(servBlock, "locPrest");
  const valoresBlock = extractBlock(xml, "valores");
  const vServPrest = extractBlock(valoresBlock, "vServPrest");
  const tribBlock = extractBlock(valoresBlock, "trib");
  const tribMun = extractBlock(tribBlock, "tribMun");
  const totTrib = extractBlock(tribBlock, "totTrib");

  return {
    chaveAcesso,
    nNFSe: extractTag(xml, "nNFSe", xml) || "—",
    nDPS: extractTag(xml, "nDPS", xml) || "—",
    serie: extractTag(xml, "serie", xml) || "—",
    dCompet: extractTag(xml, "dCompet", xml) || "",
    dhEmi: extractTag(xml, "dhEmi", xml) || "",
    dhProc: extractTag(xml, "dhProc", xml) || "",
    xLocEmi: extractTag(xml, "xLocEmi", xml) || "",
    xLocPrestacao: extractTag(xml, "xLocPrestacao", xml) || extractTag(xml, "cPaisPrestacao", locPrestBlock) || "",
    emit: {
      cnpj: extractTag(xml, "CNPJ", emitBlock) || extractTag(xml, "CNPJ", prestBlock) || "",
      xNome: extractTag(xml, "xNome", emitBlock) || extractTag(xml, "xNome", prestBlock) || "",
      xFant: extractTag(xml, "xFant", emitBlock) || "",
      fone: extractTag(xml, "fone", emitBlock) || "",
      email: extractTag(xml, "email", emitBlock) || "",
      xLgr: extractTag(xml, "xLgr", endEmit) || "",
      nro: extractTag(xml, "nro", endEmit) || "",
      xCpl: extractTag(xml, "xCpl", endEmit) || "",
      xBairro: extractTag(xml, "xBairro", endEmit) || "",
      cep: extractTag(xml, "CEP", endEmit) || "",
      uf: extractTag(xml, "UF", endEmit) || ""
    },
    toma: {
      doc: extractTag(xml, "CNPJ", tomaBlock) || extractTag(xml, "CPF", tomaBlock) || extractTag(xml, "NIF", tomaBlock) || "",
      xNome: extractTag(xml, "xNome", tomaBlock) || "—",
      xLgr: extractTag(xml, "xLgr", endToma) || "",
      nro: extractTag(xml, "nro", endToma) || "",
      xCpl: extractTag(xml, "xCpl", endToma) || "",
      xBairro: extractTag(xml, "xBairro", endToma) || "",
      cPais: extractTag(xml, "cPais", endExtToma) || "",
      cEndPost: extractTag(xml, "cEndPost", endExtToma) || extractTag(xml, "CEP", endToma) || "",
      xCidade: extractTag(xml, "xCidade", endExtToma) || "",
      xEstProvReg: extractTag(xml, "xEstProvReg", endExtToma) || extractTag(xml, "UF", endToma) || ""
    },
    serv: {
      cTribNac: extractTag(xml, "cTribNac", cServBlock) || "",
      cNBS: extractTag(xml, "cNBS", cServBlock) || "",
      xTribNac: extractTag(xml, "xTribNac", xml) || "",
      xDescServ: extractTag(xml, "xDescServ", cServBlock) || ""
    },
    valores: {
      vServ: extractTag(xml, "vServ", vServPrest) || extractTag(xml, "vServ", xml) || "0",
      vLiq: extractTag(xml, "vLiq", xml) || extractTag(xml, "vServ", xml) || "0",
      vBC: extractTag(xml, "vBC", xml) || "",
      pAliqAplic: extractTag(xml, "pAliqAplic", xml) || "",
      vISSQN: extractTag(xml, "vISSQN", xml) || "",
      tribISSQN: extractTag(xml, "tribISSQN", tribMun) || "",
      pTotTribSN: extractTag(xml, "pTotTribSN", totTrib) || ""
    }
  };
}

function renderDanfseHtml(d, { prod, chaveAcesso }) {
  const e = escapeXml;
  const emitEnd = [
    [d.emit.xLgr, d.emit.nro].filter(Boolean).join(", "),
    d.emit.xCpl,
    d.emit.xBairro,
    d.xLocEmi ? `${d.xLocEmi}${d.emit.uf ? ` - ${d.emit.uf}` : ""}` : d.emit.uf,
    d.emit.cep ? `CEP ${d.emit.cep}` : ""
  ].filter(Boolean).join(" · ");

  const tomaEnd = [
    [d.toma.xLgr, d.toma.nro].filter(Boolean).join(", "),
    d.toma.xCpl,
    d.toma.xBairro,
    [d.toma.xCidade, d.toma.xEstProvReg].filter(Boolean).join(", "),
    d.toma.cEndPost,
    d.toma.cPais
  ].filter(Boolean).join(" · ");

  const xmlUrl = `/api/xml/${encodeURIComponent(chaveAcesso)}?prod=${prod}`;
  const tribIssLabel = {
    "1": "Operacao tributavel",
    "2": "Imunidade",
    "3": "Exportacao de servico",
    "4": "Nao incidencia"
  }[d.valores.tribISSQN] || d.valores.tribISSQN || "—";

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>DANFSe #${e(d.nNFSe)} — ${e(d.toma.xNome)}</title>
  <style>
    * { box-sizing: border-box; font-family: Arial, Helvetica, sans-serif; }
    body { background: #e2e8f0; margin: 0; padding: 20px; color: #0f172a; }
    .toolbar { max-width: 800px; margin: 0 auto 14px; display: flex; gap: 10px; justify-content: flex-end; }
    .toolbar button, .toolbar a { padding: 9px 14px; border-radius: 6px; border: none; font-size: 13px; font-weight: 700; cursor: pointer; text-decoration: none; }
    .btn-print { background: #16a34a; color: #fff; }
    .btn-xml { background: #0f172a; color: #fff; }
    .page { max-width: 800px; margin: 0 auto; background: #fff; border: 1.5px solid #0f172a; padding: 18px; box-shadow: 0 6px 24px rgba(0,0,0,0.12); }
    .header { display: flex; justify-content: space-between; align-items: stretch; border-bottom: 1.5px solid #0f172a; padding-bottom: 12px; gap: 16px; }
    .title { font-size: 17px; font-weight: 800; margin: 0 0 4px; }
    .subtitle { font-size: 11px; color: #475569; margin: 0; }
    .amb-badge { display: inline-block; margin-top: 6px; padding: 2px 8px; border-radius: 4px; font-size: 10px; font-weight: 700; background: ${prod ? "#dcfce7" : "#fef3c7"}; color: ${prod ? "#166534" : "#92400e"}; border: 1px solid ${prod ? "#22c55e" : "#f59e0b"}; }
    .nfse-box { text-align: right; min-width: 190px; border-left: 1px solid #cbd5e1; padding-left: 14px; }
    .nfse-num { font-size: 20px; font-weight: 800; color: #0f172a; }
    .section { border-bottom: 1px solid #cbd5e1; padding: 10px 0; }
    .section:last-child { border-bottom: none; padding-bottom: 0; }
    .sec-title { font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.06em; color: #475569; margin: 0 0 6px; }
    .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px 14px; }
    .grid-2 { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px 14px; }
    .field .k { font-size: 10px; color: #64748b; }
    .field .v { font-size: 12.5px; font-weight: 600; color: #0f172a; margin-top: 1px; word-break: break-word; }
    .chave { font-family: monospace; font-size: 12px; letter-spacing: 0.04em; background: #f8fafc; padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 4px; word-break: break-all; }
    .desc { white-space: pre-wrap; font-size: 12px; line-height: 1.45; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 4px; padding: 8px 10px; }
    .total-box { display: flex; justify-content: space-between; align-items: center; background: #f1f5f9; border: 1px solid #94a3b8; border-radius: 6px; padding: 10px 14px; margin-top: 8px; }
    .total-box .label { font-size: 11px; font-weight: 700; color: #334155; text-transform: uppercase; }
    .total-box .amount { font-size: 18px; font-weight: 800; color: #0f172a; }
    .foot { margin-top: 12px; font-size: 10px; color: #64748b; text-align: center; }
    @media print {
      body { background: #fff; padding: 0; }
      .toolbar { display: none; }
      .page { border: 1px solid #0f172a; box-shadow: none; max-width: none; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <a class="btn-xml" href="${xmlUrl}">Baixar XML</a>
    <button class="btn-print" onclick="window.print()">Imprimir / Salvar PDF</button>
  </div>

  <div class="page">
    <div class="header">
      <div>
        <div class="title">DANFSe — Documento Auxiliar da NFS-e</div>
        <p class="subtitle">Sistema Nacional da Nota Fiscal de Serviço Eletrônica</p>
        <span class="amb-badge">${prod ? "PRODUÇÃO — DOCUMENTO FISCAL" : "HOMOLOGAÇÃO — SEM VALOR FISCAL"}</span>
      </div>
      <div class="nfse-box">
        <div style="font-size:10px;color:#64748b;font-weight:700;">NÚMERO DA NFS-e</div>
        <div class="nfse-num">${e(d.nNFSe)}</div>
        <div style="font-size:11px;color:#334155;margin-top:2px;">DPS: <b>${e(d.nDPS)}</b> · Série: <b>${e(d.serie)}</b></div>
      </div>
    </div>

    <div class="section">
      <div class="sec-title">Chave de Acesso da NFS-e</div>
      <div class="chave">${e(chaveAcesso)}</div>
      <div class="grid" style="margin-top:8px;">
        <div class="field"><div class="k">Data / Hora de Emissão</div><div class="v">${e(formatDateTimeBr(d.dhEmi))}</div></div>
        <div class="field"><div class="k">Competência</div><div class="v">${e(formatDateTimeBr(d.dCompet))}</div></div>
        <div class="field"><div class="k">Município Emissor</div><div class="v">${e(d.xLocEmi || "—")}</div></div>
      </div>
    </div>

    <div class="section">
      <div class="sec-title">Prestador do Serviço</div>
      <div class="grid-2">
        <div class="field"><div class="k">Razão Social</div><div class="v">${e(d.emit.xNome || "—")}</div></div>
        <div class="field"><div class="k">CNPJ</div><div class="v">${e(formatCnpjCpf(d.emit.cnpj))}</div></div>
      </div>
      ${emitEnd ? `<div class="field" style="margin-top:6px;"><div class="k">Endereço</div><div class="v" style="font-weight:400;">${e(emitEnd)}</div></div>` : ""}
      ${(d.emit.email || d.emit.fone) ? `<div class="grid-2" style="margin-top:6px;">
        <div class="field"><div class="k">E-mail</div><div class="v" style="font-weight:400;">${e(d.emit.email || "—")}</div></div>
        <div class="field"><div class="k">Telefone</div><div class="v" style="font-weight:400;">${e(d.emit.fone || "—")}</div></div>
      </div>` : ""}
    </div>

    <div class="section">
      <div class="sec-title">Tomador do Serviço</div>
      <div class="grid-2">
        <div class="field"><div class="k">Nome / Razão Social</div><div class="v">${e(d.toma.xNome || "—")}</div></div>
        <div class="field"><div class="k">CNPJ / CPF / NIF</div><div class="v">${e(d.toma.doc ? formatCnpjCpf(d.toma.doc) : "Exterior / Não informado")}</div></div>
      </div>
      ${tomaEnd ? `<div class="field" style="margin-top:6px;"><div class="k">Endereço</div><div class="v" style="font-weight:400;">${e(tomaEnd)}</div></div>` : ""}
    </div>

    <div class="section">
      <div class="sec-title">Serviço Prestado</div>
      <div class="grid" style="margin-bottom:8px;">
        <div class="field"><div class="k">Código Tributação Nacional</div><div class="v">${e(d.serv.cTribNac || "—")}</div></div>
        <div class="field"><div class="k">Código NBS</div><div class="v">${e(d.serv.cNBS || "—")}</div></div>
        <div class="field"><div class="k">Local da Prestação</div><div class="v">${e(d.xLocPrestacao || "—")}</div></div>
      </div>
      <div class="field"><div class="k">Discriminação do Serviço</div><div class="desc">${e(d.serv.xDescServ || "—")}</div></div>
    </div>

    <div class="section">
      <div class="sec-title">Valores e Tributação</div>
      <div class="grid">
        <div class="field"><div class="k">Tributação ISSQN</div><div class="v">${e(tribIssLabel)}</div></div>
        <div class="field"><div class="k">ISSQN</div><div class="v">${d.valores.vISSQN ? `R$ ${e(formatMoneyBr(d.valores.vISSQN))}` : "—"}</div></div>
        <div class="field"><div class="k">Tributos aprox. (SN)</div><div class="v">${d.valores.pTotTribSN ? `${e(d.valores.pTotTribSN)}%` : "—"}</div></div>
      </div>
      <div class="total-box">
        <div>
          <div class="label">Valor do Serviço</div>
          <div style="font-size:11px;color:#475569;">Valor líquido: R$ ${e(formatMoneyBr(d.valores.vLiq))}</div>
        </div>
        <div class="amount">R$ ${e(formatMoneyBr(d.valores.vServ))}</div>
      </div>
    </div>

    <div class="foot">
      Representação auxiliar gerada a partir do XML oficial da Sefin Nacional (${e(chaveAcesso)}).
    </div>
  </div>
</body>
</html>`;
}

function decodeGzipBase64(b64) {
  if (!b64 || typeof b64 !== "string") return "";
  try {
    return zlib.gunzipSync(Buffer.from(b64, "base64")).toString("utf-8");
  } catch {
    return "";
  }
}

function extractTag(xml, tag, scope) {
  const src = scope || xml;
  if (!src) return null;
  const re = new RegExp(`<(?:[\\w-]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${tag}>`, "i");
  const m = src.match(re);
  return m ? m[1].trim() : null;
}

function extractBlock(xml, tag) {
  if (!xml) return null;
  const re = new RegExp(`<(?:[\\w-]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${tag}>`, "i");
  const m = xml.match(re);
  return m ? m[1] : null;
}

function parseNfseXml(xml, meta = {}) {
  const tomaBlock = extractBlock(xml, "toma");
  const prestBlock = extractBlock(xml, "prest");
  const emitBlock = extractBlock(xml, "emit");
  const cnpjPrest = extractTag(xml, "CNPJ", prestBlock) || extractTag(xml, "CNPJ", emitBlock);
  const tomadorNome = extractTag(xml, "xNome", tomaBlock) || "";
  const vServRaw = extractTag(xml, "vServ", xml);
  const nDpsRaw = extractTag(xml, "nDPS", xml);
  const nNfseRaw = extractTag(xml, "nNFSe", xml);

  return {
    nsu: Number(meta.NSU || 0),
    chaveAcesso: meta.ChaveAcesso || "",
    nNFSe: nNfseRaw || "",
    nDPS: nDpsRaw ? Number(nDpsRaw) : null,
    serie: extractTag(xml, "serie", xml) || "",
    competencia: extractTag(xml, "dCompet", xml) || "",
    dhEmi: extractTag(xml, "dhEmi", xml) || meta.DataHoraGeracao || "",
    cnpjPrestador: cnpjPrest || "",
    tomadorNome,
    valor: vServRaw ? Number(vServRaw).toFixed(2) : null,
    descricao: extractTag(xml, "xDescServ", xml) || "",
    cancelada: false
  };
}

function isCancelEvent(item, xml) {
  const tipo = String(item.TipoEvento || "").toUpperCase();
  if (tipo.includes("CANCEL") || tipo === "101101" || tipo === "E101101" || tipo === "105102" || tipo === "E105102") {
    return true;
  }
  if (!xml) return false;
  return /<(?:[\w-]+:)?e101101\b/i.test(xml) || /<(?:[\w-]+:)?cMotivo\b/i.test(xml) && /CANCEL/i.test(xml);
}

async function consultarNotasEmitidas(pfxBuffer, prod) {
  const cnpj = requireCnpj();
  const host = getAdnHost(prod);
  const notasMap = new Map();
  const canceladas = new Set();
  let nsu = 0;
  let pages = 0;
  const MAX_PAGES = 50;
  let lastStatus = null;
  const avisos = [];

  while (pages < MAX_PAGES) {
    pages++;
    const path = `/contribuintes/DFe/${nsu}?cnpjConsulta=${cnpj}&lote=true`;
    const res = await mtlsRequest({
      hostname: host,
      path,
      method: "GET",
      pfxBuffer
    });
    lastStatus = res.status;

    if (res.status === 404) break;
    if (res.status !== 200) {
      const payloadErr = res.data || {};
      const semErros = Array.isArray(payloadErr.Erros) && payloadErr.Erros.length === 0;
      const semLote = Array.isArray(payloadErr.LoteDFe) && payloadErr.LoteDFe.length === 0;
      if (pages > 1 && res.status === 400 && semErros && semLote) break;

      if (pages === 1) {
        return { status: res.status, url: `https://${host}${path}`, erro: res.data, notas: [], ultimoDps: 0 };
      }
      avisos.push(`Parou na pagina ${pages} (HTTP ${res.status})`);
      break;
    }

    const payload = res.data || {};
    const statusProc = String(payload.StatusProcessamento || "");
    const lote = Array.isArray(payload.LoteDFe) ? payload.LoteDFe : [];
    if (!lote.length || statusProc === "NENHUM_DOCUMENTO_LOCALIZADO") break;

    let maxNsu = nsu;
    for (const item of lote) {
      const itemNsu = Number(item.NSU || 0);
      if (itemNsu > maxNsu) maxNsu = itemNsu;

      const tipoDoc = String(item.TipoDocumento || "").toUpperCase();
      const xml = decodeGzipBase64(item.ArquivoXml);

      if (tipoDoc === "NFSE") {
        const nota = parseNfseXml(xml, item);
        if (!nota.cnpjPrestador || nota.cnpjPrestador === cnpj) {
          if (nota.chaveAcesso) notasMap.set(nota.chaveAcesso, nota);
        }
      } else if (tipoDoc === "EVENTO" && isCancelEvent(item, xml)) {
        const ch = item.ChaveAcesso || extractTag(xml, "chNFSe", xml);
        if (ch) canceladas.add(ch);
      }
    }

    if (maxNsu <= nsu) break;
    nsu = maxNsu;
  }

  for (const ch of canceladas) {
    const nota = notasMap.get(ch);
    if (nota) nota.cancelada = true;
  }

  const notas = Array.from(notasMap.values()).sort((a, b) => {
    const na = Number(a.nNFSe) || 0;
    const nb = Number(b.nNFSe) || 0;
    if (nb !== na) return nb - na;
    return String(b.dhEmi).localeCompare(String(a.dhEmi));
  });

  const ultimoDps = notas.reduce((max, n) => (n.nDPS && n.nDPS > max ? n.nDPS : max), 0);

  return {
    status: 200,
    ambiente: prod ? "prod" : "homolog",
    total: notas.length,
    ultimoDps,
    ultimoNsu: nsu,
    paginasConsultadas: pages,
    lastStatus,
    avisos,
    notas
  };
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  if (req.method === "GET" && url.pathname === "/") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(fs.readFileSync("./index.html"));
  }

  if (req.method === "GET" && url.pathname === "/api/status") {
    const pfxExists = fs.existsSync(PFX_PATH);
    let pfxValido = false;
    let pfxErro = null;
    if (pfxExists) {
      try {
        loadCertAndKey(fs.readFileSync(PFX_PATH), PFX_PASSWORD);
        pfxValido = true;
      } catch (err) {
        pfxErro = err.message || "Nao foi possivel validar o certificado (confira PFX_PASSWORD).";
      }
    }
    const cnpjConfigurado = /^\d{14}$/.test(CNPJ);
    let clientesCount = 0;
    try {
      clientesCount = Object.keys(loadClientes()).length;
    } catch {
      clientesCount = 0;
    }
    const problemas = [];
    if (!cnpjConfigurado) problemas.push("CNPJ nao configurado (defina a variavel CNPJ com 14 digitos).");
    if (!pfxExists) problemas.push(`Certificado nao encontrado em ${PFX_PATH}.`);
    else if (!pfxValido) problemas.push(`Certificado nao validado: ${pfxErro}`);
    if (clientesCount === 0) problemas.push("Nenhum cliente cadastrado.");

    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({
      ok: problemas.length === 0,
      cnpjConfigurado,
      pfxPath: PFX_PATH,
      pfxExists,
      pfxValido,
      pfxErro,
      clientesCount,
      problemas
    }));
  }

  if (req.method === "GET" && url.pathname === "/api/clientes") {
    try {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(loadClientes()));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ erro: err.message }));
    }
  }

  if (req.method === "POST" && url.pathname === "/api/clientes") {
    try {
      const payload = await readJsonBody(req);
      const id = normalizeClienteId(payload.id);
      if (!id) {
        res.writeHead(400, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ erro: "ID do cliente invalido (use apenas letras, numeros, - ou _)." }));
      }
      const clientes = loadClientes();
      if (clientes[id]) {
        res.writeHead(409, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ erro: `Cliente '${id}' ja existe.` }));
      }
      clientes[id] = validateClientePayload(payload);
      saveClientes(clientes);
      res.writeHead(201, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ id, cliente: clientes[id], clientes }));
    } catch (err) {
      res.writeHead(400, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ erro: err.message }));
    }
  }

  if (req.method === "PUT" && url.pathname.startsWith("/api/clientes/")) {
    try {
      const id = normalizeClienteId(decodeURIComponent(url.pathname.slice("/api/clientes/".length)));
      if (!id) {
        res.writeHead(400, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ erro: "ID do cliente invalido." }));
      }
      const clientes = loadClientes();
      if (!clientes[id]) {
        res.writeHead(404, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ erro: `Cliente '${id}' nao encontrado.` }));
      }
      const payload = await readJsonBody(req);
      clientes[id] = validateClientePayload(payload);
      saveClientes(clientes);
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ id, cliente: clientes[id], clientes }));
    } catch (err) {
      res.writeHead(400, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ erro: err.message }));
    }
  }

  if (req.method === "DELETE" && url.pathname.startsWith("/api/clientes/")) {
    try {
      const id = normalizeClienteId(decodeURIComponent(url.pathname.slice("/api/clientes/".length)));
      const clientes = loadClientes();
      if (!clientes[id]) {
        res.writeHead(404, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ erro: `Cliente '${id}' nao encontrado.` }));
      }
      delete clientes[id];
      saveClientes(clientes);
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ ok: true, clientes }));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ erro: err.message }));
    }
  }

  if (req.method === "GET" && url.pathname === "/api/notas") {
    try {
      const prod = url.searchParams.get("prod") === "true";
      const pfxBuffer = loadPfx();
      const result = await consultarNotasEmitidas(pfxBuffer, prod);
      res.writeHead(result.status || 200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(result));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ erro: err.message }));
    }
  }

  if (req.method === "GET" && url.pathname.startsWith("/api/xml/")) {
    try {
      const chaveAcesso = decodeURIComponent(url.pathname.slice("/api/xml/".length)).replace(/[^a-zA-Z0-9]/g, "");
      if (!chaveAcesso) {
        res.writeHead(400, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ erro: "Chave de acesso invalida." }));
      }
      const prod = url.searchParams.get("prod") === "true";
      const pfxBuffer = loadPfx();
      const result = await consultarNfse(chaveAcesso, pfxBuffer, prod);
      const xmlB64 = result.data?.nfseXmlGZipB64 || "";
      const xml = decodeGzipBase64(xmlB64);
      if (result.status !== 200 || !xml) {
        res.writeHead(result.status === 200 ? 404 : (result.status || 500), { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ erro: "Nao foi possivel obter o XML da NFS-e na Sefin.", status: result.status, data: result.data }));
      }
      const nNFSe = extractTag(xml, "nNFSe", xml) || chaveAcesso;
      res.writeHead(200, {
        "Content-Type": "application/xml; charset=utf-8",
        "Content-Disposition": `attachment; filename="NFSe-${nNFSe}.xml"`
      });
      return res.end(xml);
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ erro: err.message }));
    }
  }

  if (req.method === "GET" && url.pathname.startsWith("/api/danfse/")) {
    try {
      const chaveAcesso = decodeURIComponent(url.pathname.slice("/api/danfse/".length)).replace(/[^a-zA-Z0-9]/g, "");
      if (!chaveAcesso) {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        return res.end("Chave de acesso invalida.");
      }
      const prod = url.searchParams.get("prod") === "true";
      const pfxBuffer = loadPfx();
      const result = await consultarNfse(chaveAcesso, pfxBuffer, prod);
      const xmlB64 = result.data?.nfseXmlGZipB64 || "";
      const xml = decodeGzipBase64(xmlB64);
      if (result.status !== 200 || !xml) {
        res.writeHead(result.status === 200 ? 404 : (result.status || 500), { "Content-Type": "text/html; charset=utf-8" });
        return res.end(`<pre>Nao foi possivel gerar o DANFSe (HTTP ${result.status}).\n${escapeXml(JSON.stringify(result.data, null, 2))}</pre>`);
      }
      const parsed = parseFullNfse(xml, chaveAcesso);
      const html = renderDanfseHtml(parsed, { prod, chaveAcesso });
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(html);
    } catch (err) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Erro ao gerar DANFSe: " + err.message);
    }
  }

  if (req.method === "GET" && url.pathname.startsWith("/api/dps/")) {
    try {
      const numero = Number(url.pathname.slice("/api/dps/".length));
      if (!Number.isInteger(numero) || numero <= 0) {
        res.writeHead(400, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ erro: "Numero de DPS invalido." }));
      }
      const prod = url.searchParams.get("prod") === "true";
      const pfxBuffer = loadPfx();
      const result = await consultarDps(numero, pfxBuffer, prod);
      const existe = result.status === 200 && Boolean(result.data?.chaveAcesso);
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({
        numeroDps: numero,
        idDps: makeDpsId(numero),
        existe,
        chaveAcesso: existe ? result.data.chaveAcesso : null,
        httpStatus: result.status,
        data: result.data
      }));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ erro: err.message }));
    }
  }

  if (req.method === "POST" && url.pathname === "/api/emitir") {
    try {
      const payload = await readJsonBody(req);
      const pfxBuffer = loadPfx();

      if (payload.verificarDuplicata !== false) {
        const check = await consultarDps(payload.numeroDps, pfxBuffer, payload.prod);
        if (check.status === 200 && check.data?.chaveAcesso) {
          res.writeHead(409, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({
            duplicada: true,
            chaveAcesso: check.data.chaveAcesso,
            erro: `DPS #${payload.numeroDps} ja foi emitida anteriormente (chave ${check.data.chaveAcesso}).`
          }));
        }
      }

      const { privateKeyPem, certificatePem } = loadCertAndKey(pfxBuffer, PFX_PASSWORD);
      const { id, xml } = buildDpsXml(payload);

      const sig = new SignedXml({
        privateKey: privateKeyPem,
        publicCert: certificatePem,
        signatureAlgorithm: "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256",
        canonicalizationAlgorithm: "http://www.w3.org/TR/2001/REC-xml-c14n-20010315"
      });
      sig.addReference({
        xpath: `//*[@Id='${id}']`,
        digestAlgorithm: "http://www.w3.org/2001/04/xmlenc#sha256",
        transforms: [
          "http://www.w3.org/2000/09/xmldsig#enveloped-signature",
          "http://www.w3.org/TR/2001/REC-xml-c14n-20010315"
        ]
      });
      sig.computeSignature(xml, { location: { reference: `//*[@Id='${id}']`, action: "after" } });

      const result = await sendToSefin(sig.getSignedXml(), pfxBuffer, payload.prod);
      res.writeHead(result.status || 200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(result));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ erro: err.message }));
    }
    return;
  }

  res.writeHead(404);
  res.end("Not found");
}).listen(PORT, () => {
  console.log(`Emissor NFS-e rodando em http://localhost:${PORT}`);
  if (!CNPJ) {
    console.warn("AVISO: variavel de ambiente CNPJ nao definida. Ex: CNPJ=00000000000000 PFX_PASSWORD=... npm start");
  }
});
