import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { CONFIG, makeDpsId } from "./src/config.mjs";
import { loadCertAndKey, loadPfx, signXml } from "./src/cert.mjs";
import { loadClientes, normalizeClienteId, saveClientes, validateClientePayload } from "./src/clientes.mjs";
import { buildDpsXml, buildEventoCancelamentoXml } from "./src/dps.mjs";
import { consultarDps, consultarNfse, enviarEventoNfse, sendToSefin } from "./src/sefin.mjs";
import { consultarNotasEmitidas, markNotaCanceladaNoCache } from "./src/adn.mjs";
import { parseFullNfse, renderDanfseHtml } from "./src/danfse.mjs";
import { getPtaxUsd } from "./src/ptax.mjs";
import { buildCsv, buildZip } from "./src/export.mjs";
import { decodeGzipBase64, escapeXml, extractTag } from "./src/xml.mjs";

const PUBLIC_DIR = "./public";
const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml"
};

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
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

function serveStatic(res, pathname) {
  const safePath = pathname === "/" ? "/index.html" : pathname;
  const resolved = path.normalize(safePath).replace(/^(\.\.(\/|\\|$))+/, "");
  const fullPath = path.join(PUBLIC_DIR, resolved);
  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) return false;
  const ext = path.extname(fullPath);
  res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
  res.end(fs.readFileSync(fullPath));
  return true;
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${CONFIG.PORT}`);

  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/styles.css" || url.pathname === "/app.js")) {
    if (serveStatic(res, url.pathname)) return;
  }

  if (req.method === "GET" && url.pathname === "/api/status") {
    const pfxExists = fs.existsSync(CONFIG.PFX_PATH);
    let pfxValido = false;
    let pfxErro = null;
    if (pfxExists) {
      try {
        loadCertAndKey(fs.readFileSync(CONFIG.PFX_PATH), CONFIG.PFX_PASSWORD);
        pfxValido = true;
      } catch (err) {
        pfxErro = err.message || "Nao foi possivel validar o certificado (confira PFX_PASSWORD).";
      }
    }
    const cnpjConfigurado = /^\d{14}$/.test(CONFIG.CNPJ);
    let clientesCount = 0;
    try {
      clientesCount = Object.keys(loadClientes()).length;
    } catch {
      clientesCount = 0;
    }
    const problemas = [];
    if (!cnpjConfigurado) problemas.push("CNPJ nao configurado (defina a variavel CNPJ com 14 digitos no .env ou env var).");
    if (!pfxExists) problemas.push(`Certificado nao encontrado em ${CONFIG.PFX_PATH}.`);
    else if (!pfxValido) problemas.push(`Certificado nao validado: ${pfxErro}`);
    if (clientesCount === 0) problemas.push("Nenhum cliente cadastrado.");

    return sendJson(res, 200, {
      ok: problemas.length === 0,
      cnpjConfigurado,
      serieAtual: CONFIG.SERIE,
      pfxPath: CONFIG.PFX_PATH,
      pfxExists,
      pfxValido,
      pfxErro,
      clientesCount,
      problemas
    });
  }

  if (req.method === "GET" && url.pathname === "/api/ptax") {
    try {
      const dataStr = url.searchParams.get("data") || "";
      const result = await getPtaxUsd(dataStr);
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, 502, { erro: err.message });
    }
  }

  if (req.method === "GET" && url.pathname === "/api/clientes") {
    try {
      return sendJson(res, 200, loadClientes());
    } catch (err) {
      return sendJson(res, 500, { erro: err.message });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/clientes") {
    try {
      const payload = await readJsonBody(req);
      const id = normalizeClienteId(payload.id);
      if (!id) return sendJson(res, 400, { erro: "ID do cliente invalido (use apenas letras, numeros, - ou _)." });
      const clientes = loadClientes();
      if (clientes[id]) return sendJson(res, 409, { erro: `Cliente '${id}' ja existe.` });
      clientes[id] = validateClientePayload(payload);
      saveClientes(clientes);
      return sendJson(res, 201, { id, cliente: clientes[id], clientes });
    } catch (err) {
      return sendJson(res, 400, { erro: err.message });
    }
  }

  if (req.method === "PUT" && url.pathname.startsWith("/api/clientes/")) {
    try {
      const id = normalizeClienteId(decodeURIComponent(url.pathname.slice("/api/clientes/".length)));
      if (!id) return sendJson(res, 400, { erro: "ID do cliente invalido." });
      const clientes = loadClientes();
      if (!clientes[id]) return sendJson(res, 404, { erro: `Cliente '${id}' nao encontrado.` });
      const payload = await readJsonBody(req);
      clientes[id] = validateClientePayload(payload);
      saveClientes(clientes);
      return sendJson(res, 200, { id, cliente: clientes[id], clientes });
    } catch (err) {
      return sendJson(res, 400, { erro: err.message });
    }
  }

  if (req.method === "DELETE" && url.pathname.startsWith("/api/clientes/")) {
    try {
      const id = normalizeClienteId(decodeURIComponent(url.pathname.slice("/api/clientes/".length)));
      const clientes = loadClientes();
      if (!clientes[id]) return sendJson(res, 404, { erro: `Cliente '${id}' nao encontrado.` });
      delete clientes[id];
      saveClientes(clientes);
      return sendJson(res, 200, { ok: true, clientes });
    } catch (err) {
      return sendJson(res, 500, { erro: err.message });
    }
  }

  if (req.method === "GET" && url.pathname === "/api/notas") {
    try {
      const prod = url.searchParams.get("prod") === "true";
      const fullSync = url.searchParams.get("fullSync") === "true";
      const pfxBuffer = loadPfx();
      const result = await consultarNotasEmitidas(pfxBuffer, prod, { fullSync });
      return sendJson(res, result.status || 200, result);
    } catch (err) {
      return sendJson(res, 500, { erro: err.message });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/export/csv") {
    try {
      const payload = await readJsonBody(req);
      const notas = Array.isArray(payload.notas) ? payload.notas : [];
      const csv = buildCsv(notas);
      res.writeHead(200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="nfse-export.csv"`
      });
      return res.end(csv);
    } catch (err) {
      return sendJson(res, 400, { erro: err.message });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/export/zip") {
    try {
      const payload = await readJsonBody(req);
      const prod = Boolean(payload.prod);
      const notas = Array.isArray(payload.notas) ? payload.notas : [];
      if (!notas.length) return sendJson(res, 400, { erro: "Nenhuma nota para exportar." });

      const pfxBuffer = loadPfx();
      const files = [{ name: "resumo-nfse.csv", content: buildCsv(notas) }];
      const erros = [];

      for (const n of notas) {
        if (!n.chaveAcesso) continue;
        try {
          const result = await consultarNfse(n.chaveAcesso, pfxBuffer, prod);
          const xml = decodeGzipBase64(result.data?.nfseXmlGZipB64 || "");
          if (result.status === 200 && xml) {
            const num = n.nNFSe || extractTag(xml, "nNFSe", xml) || n.chaveAcesso.slice(-10);
            const comp = String(n.competencia || "sem-data").slice(0, 10);
            const statusSuffix = n.cancelada ? "-CANCELADA" : "";
            files.push({ name: `xml/NFSe-${num}-${comp}${statusSuffix}.xml`, content: xml });
          } else {
            erros.push(`NFSe ${n.nNFSe || n.chaveAcesso}: HTTP ${result.status}`);
          }
        } catch (err) {
          erros.push(`NFSe ${n.nNFSe || n.chaveAcesso}: ${err.message}`);
        }
      }

      if (erros.length) {
        files.push({ name: "AVISOS.txt", content: "Alguns XMLs nao puderam ser baixados:\n" + erros.join("\n") });
      }

      const zipBuf = buildZip(files);
      res.writeHead(200, {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="nfse-xmls-${prod ? "prod" : "homolog"}.zip"`,
        "Content-Length": zipBuf.length
      });
      return res.end(zipBuf);
    } catch (err) {
      return sendJson(res, 500, { erro: err.message });
    }
  }

  if (req.method === "GET" && url.pathname.startsWith("/api/xml/")) {
    try {
      const chaveAcesso = decodeURIComponent(url.pathname.slice("/api/xml/".length)).replace(/[^a-zA-Z0-9]/g, "");
      if (!chaveAcesso) return sendJson(res, 400, { erro: "Chave de acesso invalida." });
      const prod = url.searchParams.get("prod") === "true";
      const pfxBuffer = loadPfx();
      const result = await consultarNfse(chaveAcesso, pfxBuffer, prod);
      const xml = decodeGzipBase64(result.data?.nfseXmlGZipB64 || "");
      if (result.status !== 200 || !xml) {
        return sendJson(res, result.status === 200 ? 404 : (result.status || 500), {
          erro: "Nao foi possivel obter o XML da NFS-e na Sefin.",
          status: result.status,
          data: result.data
        });
      }
      const nNFSe = extractTag(xml, "nNFSe", xml) || chaveAcesso;
      res.writeHead(200, {
        "Content-Type": "application/xml; charset=utf-8",
        "Content-Disposition": `attachment; filename="NFSe-${nNFSe}.xml"`
      });
      return res.end(xml);
    } catch (err) {
      return sendJson(res, 500, { erro: err.message });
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
      const xml = decodeGzipBase64(result.data?.nfseXmlGZipB64 || "");
      if (result.status !== 200 || !xml) {
        res.writeHead(result.status === 200 ? 404 : (result.status || 500), { "Content-Type": "text/html; charset=utf-8" });
        return res.end(`<pre>Nao foi possivel gerar o DANFSe (HTTP ${result.status}).\n${escapeXml(JSON.stringify(result.data, null, 2))}</pre>`);
      }
      const html = renderDanfseHtml(parseFullNfse(xml, chaveAcesso), { prod, chaveAcesso });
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
      if (!Number.isInteger(numero) || numero <= 0) return sendJson(res, 400, { erro: "Numero de DPS invalido." });
      const prod = url.searchParams.get("prod") === "true";
      const pfxBuffer = loadPfx();
      const result = await consultarDps(numero, pfxBuffer, prod);
      const existe = result.status === 200 && Boolean(result.data?.chaveAcesso);
      return sendJson(res, 200, {
        numeroDps: numero,
        idDps: makeDpsId(numero),
        existe,
        chaveAcesso: existe ? result.data.chaveAcesso : null,
        httpStatus: result.status,
        data: result.data
      });
    } catch (err) {
      return sendJson(res, 500, { erro: err.message });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/emitir") {
    try {
      const payload = await readJsonBody(req);
      const pfxBuffer = loadPfx();

      if (payload.verificarDuplicata !== false) {
        const check = await consultarDps(payload.numeroDps, pfxBuffer, payload.prod);
        if (check.status === 200 && check.data?.chaveAcesso) {
          return sendJson(res, 409, {
            duplicada: true,
            chaveAcesso: check.data.chaveAcesso,
            erro: `DPS #${payload.numeroDps} ja foi emitida anteriormente (chave ${check.data.chaveAcesso}).`
          });
        }
      }

      const { id, xml } = buildDpsXml(payload);
      const signed = signXml(xml, id, pfxBuffer);
      const result = await sendToSefin(signed, pfxBuffer, payload.prod);
      return sendJson(res, result.status || 200, result);
    } catch (err) {
      return sendJson(res, 500, { erro: err.message });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/cancelar") {
    try {
      const payload = await readJsonBody(req);
      const chaveAcesso = String(payload.chaveAcesso || "").replace(/[^a-zA-Z0-9]/g, "");
      if (!chaveAcesso) return sendJson(res, 400, { erro: "Chave de acesso invalida." });
      const prod = Boolean(payload.prod);
      const pfxBuffer = loadPfx();

      const { id, xml } = buildEventoCancelamentoXml({
        chaveAcesso,
        cMotivo: payload.cMotivo || "1",
        xMotivo: payload.xMotivo,
        prod
      });
      const signed = signXml(xml, id, pfxBuffer);
      const result = await enviarEventoNfse(chaveAcesso, signed, pfxBuffer, prod);

      if (result.status === 200 || result.status === 201) {
        markNotaCanceladaNoCache(prod, chaveAcesso);
      }
      return sendJson(res, result.status || 200, result);
    } catch (err) {
      return sendJson(res, 400, { erro: err.message });
    }
  }

  res.writeHead(404);
  res.end("Not found");
}).listen(CONFIG.PORT, () => {
  console.log(`Emissor NFS-e rodando em http://localhost:${CONFIG.PORT}`);
  if (!CONFIG.CNPJ) {
    console.warn("AVISO: CNPJ nao configurado. Crie um arquivo .env baseado em .env.example ou defina CNPJ=...");
  }
});
