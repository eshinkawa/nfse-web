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
