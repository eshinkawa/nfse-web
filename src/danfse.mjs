import { escapeXml, extractBlock, extractTag, formatCnpjCpf, formatDateTimeBr, formatMoneyBr } from "./xml.mjs";

export function parseFullNfse(xml, chaveAcesso) {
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

export function renderDanfseHtml(d, { prod, chaveAcesso }) {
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
