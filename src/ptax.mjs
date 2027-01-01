import https from "node:https";

function fetchJson(url, timeout = 10000) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout }, (res) => {
      let data = "";
      res.on("data", chunk => (data += chunk));
      res.on("end", () => {
        if (res.statusCode !== 200) {
          return reject(new Error(`HTTP ${res.statusCode} ao consultar PTAX do Banco Central.`));
        }
        try { resolve(JSON.parse(data)); }
        catch { reject(new Error("Resposta invalida da API PTAX do Banco Central.")); }
      });
    });
    req.on("timeout", () => req.destroy(new Error("Timeout ao consultar PTAX do Banco Central.")));
    req.on("error", reject);
  });
}

function formatBcbDate(dateObj) {
  const mm = String(dateObj.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dateObj.getUTCDate()).padStart(2, "0");
  const yyyy = dateObj.getUTCFullYear();
  return `${mm}-${dd}-${yyyy}`;
}

function toIsoDate(dateObj) {
  const mm = String(dateObj.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dateObj.getUTCDate()).padStart(2, "0");
  return `${dateObj.getUTCFullYear()}-${mm}-${dd}`;
}

/**
 * Consulta a cotacao oficial PTAX (USD/BRL) no Banco Central (Olinda API).
 * Caso nao haja boletim no dia (fim de semana/feriado), recua ate 7 dias uteis.
 */
export async function getPtaxUsd(dateStr) {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(dateStr || "")
    ? new Date(`${dateStr}T12:00:00Z`)
    : new Date();

  const start = new Date(base);
  start.setUTCDate(start.getUTCDate() - 10);

  const dataInicial = formatBcbDate(start);
  const dataFinal = formatBcbDate(base);
  const url = `https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/CotacaoDolarPeriodo(dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)?@dataInicial='${dataInicial}'&@dataFinalCotacao='${dataFinal}'&$orderby=dataHoraCotacao%20desc&$top=1&$format=json`;

  const json = await fetchJson(url);
  const item = json?.value?.[0];
  if (!item) {
    throw new Error(`Nenhuma cotacao PTAX encontrada entre ${toIsoDate(start)} e ${toIsoDate(base)}.`);
  }

  return {
    dataSolicitada: toIsoDate(base),
    dataCotacao: String(item.dataHoraCotacao || "").slice(0, 10),
    dataHoraCotacao: item.dataHoraCotacao,
    cotacaoCompra: Number(item.cotacaoCompra),
    cotacaoVenda: Number(item.cotacaoVenda),
    fonte: "Banco Central do Brasil (PTAX)"
  };
}
