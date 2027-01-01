import fs from "node:fs";
import { CONFIG, getAdnHost, getCachePath, requireCnpj } from "./config.mjs";
import { decodeGzipBase64, extractBlock, extractTag } from "./xml.mjs";
import { mtlsRequest } from "./sefin.mjs";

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
    serie: String(extractTag(xml, "serie", xml) || "").padStart(5, "0"),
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
  return /<(?:[\w-]+:)?e101101\b/i.test(xml) || (/<(?:[\w-]+:)?cMotivo\b/i.test(xml) && /CANCEL/i.test(xml));
}

function loadCache(prod) {
  const cachePath = getCachePath(prod);
  if (!fs.existsSync(cachePath)) return { ultimoNsu: 0, notas: {}, canceladas: [], updatedAt: null };
  try {
    const parsed = JSON.parse(fs.readFileSync(cachePath, "utf-8"));
    return {
      ultimoNsu: Number(parsed.ultimoNsu || 0),
      notas: parsed.notas && typeof parsed.notas === "object" ? parsed.notas : {},
      canceladas: Array.isArray(parsed.canceladas) ? parsed.canceladas : [],
      updatedAt: parsed.updatedAt || null
    };
  } catch {
    return { ultimoNsu: 0, notas: {}, canceladas: [], updatedAt: null };
  }
}

function saveCache(prod, cache) {
  const cachePath = getCachePath(prod);
  cache.updatedAt = new Date().toISOString();
  fs.writeFileSync(cachePath, JSON.stringify(cache, null, 2), "utf-8");
}

export function markNotaCanceladaNoCache(prod, chaveAcesso) {
  const cache = loadCache(prod);
  if (!cache.canceladas.includes(chaveAcesso)) {
    cache.canceladas.push(chaveAcesso);
  }
  if (cache.notas[chaveAcesso]) {
    cache.notas[chaveAcesso].cancelada = true;
  }
  saveCache(prod, cache);
}

export function computeResumos(notas) {
  const porMes = new Map();
  const porCliente = new Map();

  for (const n of notas) {
    if (n.cancelada) continue;
    const val = Number(n.valor || 0);
    const mes = String(n.competencia || n.dhEmi || "").slice(0, 7) || "sem-data";
    const cli = n.tomadorNome || "Sem tomador";

    const m = porMes.get(mes) || { mes, quantidade: 0, total: 0 };
    m.quantidade++;
    m.total += val;
    porMes.set(mes, m);

    const c = porCliente.get(cli) || { cliente: cli, quantidade: 0, total: 0 };
    c.quantidade++;
    c.total += val;
    porCliente.set(cli, c);
  }

  return {
    porMes: Array.from(porMes.values())
      .map(x => ({ ...x, total: Number(x.total.toFixed(2)) }))
      .sort((a, b) => b.mes.localeCompare(a.mes)),
    porCliente: Array.from(porCliente.values())
      .map(x => ({ ...x, total: Number(x.total.toFixed(2)) }))
      .sort((a, b) => b.total - a.total)
  };
}

export async function consultarNotasEmitidas(pfxBuffer, prod, { fullSync = false } = {}) {
  const cnpj = requireCnpj();
  const host = getAdnHost(prod);
  const cache = fullSync ? { ultimoNsu: 0, notas: {}, canceladas: [], updatedAt: null } : loadCache(prod);
  const notasMap = new Map(Object.entries(cache.notas));
  const canceladas = new Set(cache.canceladas);

  let nsu = cache.ultimoNsu;
  const nsuInicial = nsu;
  let pages = 0;
  let novosDocumentos = 0;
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
      // Quando partimos de um cache (nsuInicial > 0) e o ADN responde 400 vazio, significa "nada novo"
      if ((pages > 1 || nsuInicial > 0) && res.status === 400 && semErros && semLote) break;

      if (pages === 1 && nsuInicial === 0) {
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
      if (itemNsu <= nsuInicial) continue;

      const tipoDoc = String(item.TipoDocumento || "").toUpperCase();
      const xml = decodeGzipBase64(item.ArquivoXml);
      novosDocumentos++;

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

  const notasObj = Object.fromEntries(notasMap.entries());
  const nextCache = {
    ultimoNsu: nsu,
    notas: notasObj,
    canceladas: Array.from(canceladas),
    updatedAt: null
  };
  saveCache(prod, nextCache);

  const notas = Array.from(notasMap.values()).sort((a, b) => {
    const na = Number(a.nNFSe) || 0;
    const nb = Number(b.nNFSe) || 0;
    if (nb !== na) return nb - na;
    return String(b.dhEmi).localeCompare(String(a.dhEmi));
  });

  // Sugere o proximo DPS apenas da serie atual (CONFIG.SERIE), evitando ruido de series antigas
  const serieAtualNum = Number(CONFIG.SERIE);
  const ultimoDpsSerie = notas.reduce((max, n) => {
    const mesmaSerie = Number(n.serie || 0) === serieAtualNum;
    if (mesmaSerie && n.nDPS && n.nDPS > max) return n.nDPS;
    return max;
  }, 0);
  const ultimoDpsGeral = notas.reduce((max, n) => (n.nDPS && n.nDPS > max ? n.nDPS : max), 0);

  return {
    status: 200,
    ambiente: prod ? "prod" : "homolog",
    serieAtual: CONFIG.SERIE,
    total: notas.length,
    ultimoDps: ultimoDpsSerie || ultimoDpsGeral,
    ultimoDpsSerie,
    ultimoDpsGeral,
    ultimoNsu: nsu,
    cacheUsado: !fullSync && nsuInicial > 0,
    novosDocumentos,
    cacheUpdatedAt: nextCache.updatedAt,
    paginasConsultadas: pages,
    lastStatus,
    avisos,
    resumo: computeResumos(notas),
    notas
  };
}
