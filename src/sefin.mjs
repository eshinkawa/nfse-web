import https from "node:https";
import { CONFIG, getSefinHost, makeDpsId } from "./config.mjs";
import { gzipBase64 } from "./xml.mjs";

export function mtlsRequest({ hostname, path, method = "GET", body = null, pfxBuffer, timeout = 30000 }) {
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
      passphrase: CONFIG.PFX_PASSWORD,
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

export function sendToSefin(signedXml, pfxBuffer, prod) {
  const body = JSON.stringify({ dpsXmlGZipB64: gzipBase64(signedXml) });
  return mtlsRequest({
    hostname: getSefinHost(prod),
    path: "/SefinNacional/nfse",
    method: "POST",
    body,
    pfxBuffer
  });
}

export function consultarDps(numeroDps, pfxBuffer, prod) {
  const id = makeDpsId(numeroDps);
  return mtlsRequest({
    hostname: getSefinHost(prod),
    path: `/SefinNacional/dps/${encodeURIComponent(id)}`,
    method: "GET",
    pfxBuffer
  });
}

export function consultarNfse(chaveAcesso, pfxBuffer, prod) {
  return mtlsRequest({
    hostname: getSefinHost(prod),
    path: `/SefinNacional/nfse/${encodeURIComponent(chaveAcesso)}`,
    method: "GET",
    pfxBuffer
  });
}

export function enviarEventoNfse(chaveAcesso, signedEventoXml, pfxBuffer, prod) {
  const body = JSON.stringify({ pedidoRegistroEventoXmlGZipB64: gzipBase64(signedEventoXml) });
  return mtlsRequest({
    hostname: getSefinHost(prod),
    path: `/SefinNacional/nfse/${encodeURIComponent(chaveAcesso)}/eventos`,
    method: "POST",
    body,
    pfxBuffer
  });
}
