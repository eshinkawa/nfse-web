const CLIENTE_NOMES = {};
let clientesMap = {};
let editingClienteId = null;
let cancelTarget = null;
let serieAtual = "00001";

const dataInput = document.getElementById("data");
dataInput.value = new Date().toISOString().split("T")[0];
const saida = document.getElementById("saida");
const numInput = document.getElementById("numeroDps");
const ambInput = document.getElementById("ambiente");
const checkDupInput = document.getElementById("checkDup");
const filtroInput = document.getElementById("filtroNotas");
const filtroDataIniInput = document.getElementById("filtroDataIni");
const filtroDataFimInput = document.getElementById("filtroDataFim");

let notasCache = { prod: null, notas: [], ultimoDps: 0, ultimoDpsGeral: 0, resumo: null };
let paginaAtual = 1;
let itensPorPagina = 10;

function isProd() {
  return ambInput.value === "prod";
}

function showToast(msg, tipo = "erro") {
  const cont = document.getElementById("toasts");
  const el = document.createElement("div");
  el.className = "toast " + tipo;
  el.textContent = msg;
  cont.appendChild(el);
  requestAnimationFrame(() => el.classList.add("show"));
  setTimeout(() => {
    el.classList.remove("show");
    setTimeout(() => el.remove(), 300);
  }, 5000);
}

function erroDaResposta(r) {
  if (r.erro) return typeof r.erro === "string" ? r.erro : JSON.stringify(r.erro);
  const errs = r.data && (r.data.erros || r.data.Erros);
  if (Array.isArray(errs) && errs.length) {
    return errs.map(e => ((e.Codigo || e.codigo || "") + " " + (e.Descricao || e.descricao || "")).trim()).join(" | ");
  }
  if (r.httpStatus && r.httpStatus !== 200 && r.httpStatus !== 201) return "HTTP " + r.httpStatus;
  return null;
}

function normalizarTexto(s) {
  return String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function formatBRL(v) {
  return Number(v || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getNotasFiltradas() {
  const notas = notasCache.notas || [];
  const termo = normalizarTexto(filtroInput.value);
  const dataIni = filtroDataIniInput.value;
  const dataFim = filtroDataFimInput.value;

  return notas.filter(n => {
    if (termo) {
      const hay = normalizarTexto([n.nNFSe, n.nDPS, n.competencia, n.tomadorNome, n.valor, n.chaveAcesso].join(" "));
      if (!hay.includes(termo)) return false;
    }
    const comp = String(n.competencia || "").slice(0, 10);
    if (dataIni && (!comp || comp < dataIni)) return false;
    if (dataFim && (!comp || comp > dataFim)) return false;
    return true;
  });
}

// --- Status Banner ---
async function verificarStatus() {
  const banner = document.getElementById("statusBanner");
  if (!banner) return;
  try {
    const res = await fetch("/api/status");
    const s = await res.json();
    if (s.serieAtual) serieAtual = s.serieAtual;
    banner.classList.remove("hidden", "ok", "warn");
    if (s.ok) {
      banner.classList.add("ok");
      banner.innerHTML = `
        <div><strong>Ambiente validado</strong> Certificado A1 carregado (${escapeHtml(s.pfxPath)}) · Série <b>${escapeHtml(serieAtual)}</b> · ${s.clientesCount} cliente(s).</div>
        <button class="secondary inline" id="revalidarStatusBtn">Revalidar</button>
      `;
    } else {
      banner.classList.add("warn");
      const itens = (s.problemas || ["Dados ainda não validados."]).map(p => `<li>${escapeHtml(p)}</li>`).join("");
      banner.innerHTML = `
        <div><strong>Configuração pendente / dados não validados</strong><ul>${itens}</ul></div>
        <button class="secondary inline" id="revalidarStatusBtn">Revalidar</button>
      `;
    }
  } catch (e) {
    banner.classList.remove("hidden", "ok");
    banner.classList.add("warn");
    banner.innerHTML = `
      <div><strong>Não foi possível verificar o status do servidor</strong> ${escapeHtml(e.message)}</div>
      <button class="secondary inline" id="revalidarStatusBtn">Revalidar</button>
    `;
  }
  const btn = document.getElementById("revalidarStatusBtn");
  if (btn) btn.onclick = verificarStatus;
}

// --- Clientes CRUD ---
function aplicarClientes(data) {
  if (!data || typeof data !== "object") return;
  clientesMap = data;
  for (const k of Object.keys(CLIENTE_NOMES)) delete CLIENTE_NOMES[k];
  for (const [k, v] of Object.entries(data)) {
    if (v && v.xNome) CLIENTE_NOMES[k] = v.xNome;
  }

  const sel = document.getElementById("cliente");
  const prev = sel.value;
  const entries = Object.entries(data);
  sel.innerHTML = entries.map(([id, c]) => {
    const loc = [c.xCidade, c.xEstProvReg, c.cPais && c.cPais !== "US" ? c.cPais : ""].filter(Boolean).join(", ");
    return `<option value="${escapeHtml(id)}">${escapeHtml(c.xNome)}${loc ? ` (${escapeHtml(loc)})` : ""}</option>`;
  }).join("");
  if (data[prev]) sel.value = prev;

  const info = document.getElementById("clientesValidosInfo");
  if (info) {
    const ids = entries.map(([id]) => `<b>${escapeHtml(id)}</b>`).join(", ");
    info.innerHTML = `Clientes válidos (para importação CSV): ${ids || "<i>nenhum</i>"}. Use <b>USD</b> para converter via PTAX. O Nº DPS incrementa só nas enviadas.`;
  }
  atualizarSelectsLote();
  renderClientes();
}

function buildClienteOptionsHtml(selectedId) {
  const entries = Object.entries(clientesMap);
  return entries.map(([id, c]) => {
    const loc = [c.xCidade, c.xEstProvReg, c.cPais && c.cPais !== "US" ? c.cPais : ""].filter(Boolean).join(", ");
    const selAttr = id === selectedId ? " selected" : "";
    return `<option value="${escapeHtml(id)}"${selAttr}>${escapeHtml(c.xNome)}${loc ? ` (${escapeHtml(loc)})` : ""}</option>`;
  }).join("");
}

function addBatchRow({ cliente = "", moeda = "BRL", valor = "", competencia = "" } = {}) {
  const cont = document.getElementById("batchRows");
  if (!cont) return;
  const row = document.createElement("div");
  row.className = "batch-row";
  const compVal = competencia || dataInput.value;
  row.innerHTML = `
    <select class="batch-cliente" title="Cliente">${buildClienteOptionsHtml(cliente)}</select>
    <select class="batch-moeda" title="Moeda">
      <option value="BRL"${moeda === "BRL" ? " selected" : ""}>R$</option>
      <option value="USD"${moeda === "USD" ? " selected" : ""}>USD</option>
    </select>
    <input class="batch-valor" type="number" step="0.01" placeholder="0.00" value="${escapeHtml(valor)}" />
    <input class="batch-data" type="date" value="${escapeHtml(compVal)}" />
    <button class="btn-remove" type="button" title="Remover linha">×</button>
  `;
  row.querySelector(".btn-remove").onclick = () => {
    row.remove();
    if (!cont.children.length) addBatchRow();
  };
  cont.appendChild(row);
}

function atualizarSelectsLote() {
  const cont = document.getElementById("batchRows");
  if (!cont) return;
  if (!cont.children.length) {
    addBatchRow();
    return;
  }
  cont.querySelectorAll("select.batch-cliente").forEach(sel => {
    const prev = sel.value;
    sel.innerHTML = buildClienteOptionsHtml(clientesMap[prev] ? prev : "");
  });
}

document.getElementById("addBatchRowBtn").onclick = () => addBatchRow();
document.getElementById("toggleBatchPasteBtn").onclick = () => {
  document.getElementById("batchPasteBox").classList.toggle("hidden");
};
document.getElementById("importBatchPasteBtn").onclick = () => {
  const raw = document.getElementById("batchPasteInput").value;
  const lines = raw.split("\n").map(l => l.trim()).filter(Boolean);
  if (!lines.length) { showToast("Cole pelo menos uma linha.", "aviso"); return; }
  const cont = document.getElementById("batchRows");
  const isFirstEmpty = cont.children.length === 1 && !cont.querySelector(".batch-valor")?.value;
  if (isFirstEmpty) cont.innerHTML = "";
  let importadas = 0;
  for (const line of lines) {
    const [cliRaw, valorRaw, comp] = line.split(",").map(s => s.trim());
    const isUsd = /^USD\s+/i.test(valorRaw || "");
    const valorNum = parseFloat(String(valorRaw || "").replace(/^USD\s+/i, ""));
    addBatchRow({
      cliente: clientesMap[cliRaw] ? cliRaw : "",
      moeda: isUsd ? "USD" : "BRL",
      valor: Number.isFinite(valorNum) ? valorNum.toFixed(2) : "",
      competencia: comp || dataInput.value
    });
    importadas++;
  }
  document.getElementById("batchPasteInput").value = "";
  document.getElementById("batchPasteBox").classList.add("hidden");
  showToast(`${importadas} linha(s) importada(s) ✓`, "sucesso");
};

function carregarClientes() {
  return fetch("/api/clientes")
    .then(r => r.ok ? r.json() : null)
    .then(data => { if (data) aplicarClientes(data); })
    .catch(() => {});
}

function limparFormCliente() {
  editingClienteId = null;
  document.getElementById("clienteFormTitle").textContent = "Adicionar cliente";
  const idEl = document.getElementById("cliId");
  idEl.value = "";
  idEl.disabled = false;
  for (const id of ["cliNome", "cliLgr", "cliNro", "cliCpl", "cliBairro", "cliCep", "cliCidade", "cliEstado", "cliDesc"]) {
    document.getElementById(id).value = "";
  }
  document.getElementById("cliPais").value = "US";
  document.getElementById("cliCancelarBtn").classList.add("hidden");
}

function editarCliente(id) {
  const c = clientesMap[id];
  if (!c) return;
  editingClienteId = id;
  document.getElementById("clienteFormTitle").textContent = `Editar cliente: ${id}`;
  const idEl = document.getElementById("cliId");
  idEl.value = id;
  idEl.disabled = true;
  document.getElementById("cliNome").value = c.xNome || "";
  document.getElementById("cliLgr").value = c.xLgr || "";
  document.getElementById("cliNro").value = c.nro || "";
  document.getElementById("cliCpl").value = c.xCpl || "";
  document.getElementById("cliBairro").value = c.xBairro || "";
  document.getElementById("cliCep").value = c.cEndPost || "";
  document.getElementById("cliCidade").value = c.xCidade || "";
  document.getElementById("cliEstado").value = c.xEstProvReg || "";
  document.getElementById("cliPais").value = c.cPais || "US";
  document.getElementById("cliDesc").value = c.xDescServ || "";
  document.getElementById("cliCancelarBtn").classList.remove("hidden");
  document.getElementById("cliNome").focus();
}

function renderClientes() {
  const wrap = document.getElementById("clientesListaWrap");
  if (!wrap) return;
  const entries = Object.entries(clientesMap);
  if (!entries.length) {
    wrap.innerHTML = `<div class="empty">Nenhum cliente cadastrado.</div>`;
    return;
  }
  wrap.innerHTML = entries.map(([id, c]) => {
    const end = [c.xLgr, c.nro, c.xCpl, c.xCidade, c.xEstProvReg, c.cPais || "US"].filter(Boolean).join(", ");
    return `
      <div class="client-item">
        <div class="client-meta">
          <div class="name"><code>${escapeHtml(id)}</code> — ${escapeHtml(c.xNome)}</div>
          <div class="sub">${escapeHtml(end)}</div>
        </div>
        <div class="client-actions">
          <button class="secondary inline" data-edit="${escapeHtml(id)}">Editar</button>
          <button class="secondary inline" data-del="${escapeHtml(id)}" style="color:#fca5a5;">Excluir</button>
        </div>
      </div>
    `;
  }).join("");

  wrap.querySelectorAll("button[data-edit]").forEach(btn => {
    btn.onclick = () => editarCliente(btn.dataset.edit);
  });
  wrap.querySelectorAll("button[data-del]").forEach(btn => {
    btn.onclick = async () => {
      const id = btn.dataset.del;
      if (!confirm(`Excluir o cliente "${id}" (${clientesMap[id]?.xNome || ""})?`)) return;
      try {
        const res = await fetch(`/api/clientes/${encodeURIComponent(id)}`, { method: "DELETE" });
        const data = await res.json();
        if (!res.ok || data.erro) { showToast(data.erro || `Erro HTTP ${res.status}`, "erro"); return; }
        if (editingClienteId === id) limparFormCliente();
        aplicarClientes(data.clientes);
        verificarStatus();
        showToast(`Cliente '${id}' excluído`, "sucesso");
      } catch (e) {
        showToast("Falha ao excluir cliente: " + e.message, "erro");
      }
    };
  });
}

document.getElementById("cliCancelarBtn").onclick = limparFormCliente;
document.getElementById("cliSalvarBtn").onclick = async () => {
  const payload = {
    id: document.getElementById("cliId").value.trim(),
    xNome: document.getElementById("cliNome").value.trim(),
    xLgr: document.getElementById("cliLgr").value.trim(),
    nro: document.getElementById("cliNro").value.trim(),
    xCpl: document.getElementById("cliCpl").value.trim(),
    xBairro: document.getElementById("cliBairro").value.trim(),
    cEndPost: document.getElementById("cliCep").value.trim(),
    xCidade: document.getElementById("cliCidade").value.trim(),
    xEstProvReg: document.getElementById("cliEstado").value.trim(),
    cPais: document.getElementById("cliPais").value.trim().toUpperCase() || "US",
    xDescServ: document.getElementById("cliDesc").value.trim()
  };

  const isEdit = Boolean(editingClienteId);
  const url = isEdit ? `/api/clientes/${encodeURIComponent(editingClienteId)}` : "/api/clientes";
  const method = isEdit ? "PUT" : "POST";

  try {
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok || data.erro) { showToast(data.erro || `Erro HTTP ${res.status}`, "erro"); return; }
    aplicarClientes(data.clientes);
    limparFormCliente();
    verificarStatus();
    showToast(isEdit ? `Cliente '${data.id}' atualizado ✓` : `Cliente '${data.id}' adicionado ✓`, "sucesso");
  } catch (e) {
    showToast("Falha ao salvar cliente: " + e.message, "erro");
  }
};

// --- Tabs ---
function setActiveTab(tabId, paneId) {
  for (const id of ["tabSingle", "tabBatch", "tabNotas", "tabResumo", "tabClientes"]) {
    document.getElementById(id).classList.toggle("active", id === tabId);
  }
  for (const id of ["paneSingle", "paneBatch", "paneNotas", "paneResumo", "paneClientes"]) {
    document.getElementById(id).classList.toggle("hidden", id !== paneId);
  }
}

document.getElementById("tabSingle").onclick = () => setActiveTab("tabSingle", "paneSingle");
document.getElementById("tabBatch").onclick = () => setActiveTab("tabBatch", "paneBatch");
document.getElementById("tabNotas").onclick = () => setActiveTab("tabNotas", "paneNotas");
document.getElementById("tabResumo").onclick = () => {
  setActiveTab("tabResumo", "paneResumo");
  if (notasCache.prod === isProd()) renderResumo();
};
document.getElementById("tabClientes").onclick = () => setActiveTab("tabClientes", "paneClientes");

ambInput.onchange = () => {
  notasCache = { prod: null, notas: [], ultimoDps: 0, ultimoDpsGeral: 0, resumo: null };
  paginaAtual = 1;
  document.getElementById("notasResumo").classList.add("hidden");
  document.getElementById("notasPaginacao").classList.add("hidden");
  document.getElementById("cacheStatusInfo").textContent = `Ambiente alterado para ${isProd() ? "Produção" : "Homologação"}.`;
  document.getElementById("notasTabelaWrap").innerHTML =
    `<div class="empty">Ambiente alterado para <b>${isProd() ? "Produção" : "Homologação"}</b>. Clique em "Consultar emitidas".</div>`;
  document.getElementById("resumoConteudo").innerHTML =
    `<div class="table-wrap"><div class="empty">Clique em "Atualizar do ADN" para gerar o resumo deste ambiente.</div></div>`;
};

// --- PTAX ---
async function buscarPtax(dataStr) {
  const res = await fetch(`/api/ptax?data=${encodeURIComponent(dataStr || "")}`);
  const data = await res.json();
  if (!res.ok || data.erro) throw new Error(data.erro || `HTTP ${res.status}`);
  return data;
}

document.getElementById("converterPtaxBtn").onclick = async () => {
  const usd = parseFloat(document.getElementById("valorUsd").value);
  if (!usd || usd <= 0) { showToast("Informe um valor em USD válido.", "erro"); return; }
  const info = document.getElementById("ptaxInfo");
  info.textContent = "Consultando PTAX do Banco Central...";
  try {
    const ptax = await buscarPtax(dataInput.value);
    const brl = (usd * ptax.cotacaoVenda).toFixed(2);
    document.getElementById("valor").value = brl;
    info.innerHTML = `PTAX venda <b>R$ ${ptax.cotacaoVenda.toFixed(4)}</b> (${ptax.dataCotacao}) → US$ ${formatBRL(usd)} = <b>R$ ${formatBRL(brl)}</b>`;
    showToast(`Convertido via PTAX (${ptax.dataCotacao}): R$ ${formatBRL(brl)}`, "sucesso");
  } catch (e) {
    info.textContent = "Erro ao consultar PTAX: " + e.message;
    showToast("Erro PTAX: " + e.message, "erro");
  }
};

// --- Consulta ADN + Cache ---
async function consultarNotas({ fullSync = false } = {}) {
  const prod = isProd();
  const btn = document.getElementById("consultarNotasBtn");
  const syncBtn = document.getElementById("syncCompletoBtn");
  btn.disabled = true;
  syncBtn.disabled = true;
  saida.textContent = `${fullSync ? "Sincronização completa" : "Consultando notas"} no ADN (${prod ? "Produção" : "Homologação"})...`;
  try {
    const res = await fetch(`/api/notas?prod=${prod}${fullSync ? "&fullSync=true" : ""}`);
    const data = await res.json();
    if (!res.ok || data.erro) {
      saida.textContent = JSON.stringify(data, null, 2);
      showToast("Erro ao consultar notas emitidas: " + (typeof data.erro === "string" ? data.erro : `HTTP ${res.status}`), "erro");
      return null;
    }
    if (data.serieAtual) serieAtual = data.serieAtual;
    notasCache = {
      prod,
      notas: data.notas || [],
      ultimoDps: data.ultimoDps || 0,
      ultimoDpsGeral: data.ultimoDpsGeral || 0,
      resumo: data.resumo || null
    };
    const cacheEl = document.getElementById("cacheStatusInfo");
    cacheEl.textContent = data.cacheUsado
      ? `Cache incremental · NSU ${data.ultimoNsu} · +${data.novosDocumentos} doc(s) novo(s)`
      : `Sync completo · NSU ${data.ultimoNsu} · ${data.total} nota(s)`;
    paginaAtual = 1;
    renderNotas();
    renderResumo();
    saida.textContent = JSON.stringify({
      ambiente: data.ambiente,
      serieAtual: data.serieAtual,
      total: data.total,
      ultimoDpsSerie: data.ultimoDpsSerie,
      ultimoDpsGeral: data.ultimoDpsGeral,
      cacheUsado: data.cacheUsado,
      novosDocumentos: data.novosDocumentos,
      paginasConsultadas: data.paginasConsultadas,
      avisos: data.avisos
    }, null, 2);
    showToast(`${data.total} nota(s) em ${prod ? "Produção" : "Homologação"} (${data.cacheUsado ? `+${data.novosDocumentos} nova(s)` : "sync completo"})`, "sucesso");
    return notasCache;
  } catch (e) {
    saida.textContent = "Falha ao consultar notas: " + e.message;
    showToast("Falha de conexão ao consultar ADN: " + e.message, "erro");
    return null;
  } finally {
    btn.disabled = false;
    syncBtn.disabled = false;
  }
}

document.getElementById("consultarNotasBtn").onclick = () => consultarNotas({ fullSync: false });
document.getElementById("syncCompletoBtn").onclick = () => consultarNotas({ fullSync: true });
document.getElementById("atualizarResumoBtn").onclick = () => consultarNotas({ fullSync: false });

// --- Exportacao CSV / ZIP ---
async function downloadBlob(url, body, fallbackFilename) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ erro: `HTTP ${res.status}` }));
    throw new Error(err.erro || `HTTP ${res.status}`);
  }
  const blob = await res.blob();
  const a = document.createElement("a");
  const objUrl = URL.createObjectURL(blob);
  a.href = objUrl;
  a.download = fallbackFilename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objUrl);
}

document.getElementById("exportCsvBtn").onclick = async () => {
  const filtradas = getNotasFiltradas();
  if (!filtradas.length) { showToast("Nenhuma nota para exportar.", "aviso"); return; }
  try {
    await downloadBlob("/api/export/csv", { notas: filtradas }, `nfse-${isProd() ? "prod" : "homolog"}.csv`);
    showToast(`CSV exportado (${filtradas.length} nota(s)) ✓`, "sucesso");
  } catch (e) {
    showToast("Erro ao exportar CSV: " + e.message, "erro");
  }
};

document.getElementById("exportZipBtn").onclick = async () => {
  const filtradas = getNotasFiltradas();
  if (!filtradas.length) { showToast("Nenhuma nota para exportar.", "aviso"); return; }
  const btn = document.getElementById("exportZipBtn");
  btn.disabled = true;
  btn.textContent = "Gerando ZIP...";
  try {
    await downloadBlob("/api/export/zip", { prod: isProd(), notas: filtradas }, `nfse-xmls-${isProd() ? "prod" : "homolog"}.zip`);
    showToast(`ZIP exportado (${filtradas.length} nota(s) + CSV) ✓`, "sucesso");
  } catch (e) {
    showToast("Erro ao gerar ZIP: " + e.message, "erro");
  } finally {
    btn.disabled = false;
    btn.textContent = "Baixar XMLs (ZIP)";
  }
};

// --- Modal de Cancelamento ---
function abrirModalCancelamento(nota) {
  cancelTarget = nota;
  document.getElementById("cancelModalDesc").innerHTML =
    `Você está prestes a cancelar a <b>NFS-e #${escapeHtml(nota.nNFSe)}</b> (${escapeHtml(nota.tomadorNome)}, <b>R$ ${formatBRL(nota.valor)}</b>, competência ${escapeHtml(nota.competencia)}).<br/>Chave: <code style="font-size:0.75rem;">${escapeHtml(nota.chaveAcesso)}</code>`;
  document.getElementById("cancelMotivoCod").value = "1";
  document.getElementById("cancelMotivoTxt").value = "";
  document.getElementById("cancelModal").classList.remove("hidden");
  document.getElementById("cancelMotivoTxt").focus();
}

document.getElementById("cancelFecharBtn").onclick = () => {
  cancelTarget = null;
  document.getElementById("cancelModal").classList.add("hidden");
};

document.getElementById("cancelConfirmarBtn").onclick = async () => {
  if (!cancelTarget) return;
  const cMotivo = document.getElementById("cancelMotivoCod").value;
  const xMotivo = document.getElementById("cancelMotivoTxt").value.trim();
  if (xMotivo.length < 15) {
    showToast("A justificativa precisa ter pelo menos 15 caracteres.", "aviso");
    return;
  }
  if (!confirm(`Confirmar o cancelamento DEFINITIVO da NFS-e #${cancelTarget.nNFSe} em ${isProd() ? "PRODUÇÃO" : "HOMOLOGAÇÃO"}?`)) {
    return;
  }
  const btn = document.getElementById("cancelConfirmarBtn");
  btn.disabled = true;
  try {
    const res = await fetch("/api/cancelar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chaveAcesso: cancelTarget.chaveAcesso,
        cMotivo,
        xMotivo,
        prod: isProd()
      })
    });
    const data = await res.json();
    saida.textContent = JSON.stringify(data, null, 2);
    if (!res.ok || data.erro) {
      showToast("Erro ao cancelar: " + (erroDaResposta({ httpStatus: res.status, ...data }) || `HTTP ${res.status}`), "erro");
      return;
    }
    const alvo = notasCache.notas.find(n => n.chaveAcesso === cancelTarget.chaveAcesso);
    if (alvo) alvo.cancelada = true;
    document.getElementById("cancelModal").classList.add("hidden");
    showToast(`NFS-e #${cancelTarget.nNFSe} cancelada com sucesso ✓`, "sucesso");
    cancelTarget = null;
    renderNotas();
    renderResumo();
  } catch (e) {
    showToast("Falha de conexão ao cancelar: " + e.message, "erro");
  } finally {
    btn.disabled = false;
  }
};

// --- Tabela Emitidas ---
function renderNotas() {
  const resumo = document.getElementById("notasResumo");
  const wrap = document.getElementById("notasTabelaWrap");
  const pagEl = document.getElementById("notasPaginacao");
  const notas = notasCache.notas || [];
  const filtradas = getNotasFiltradas();

  const ativas = filtradas.filter(n => !n.cancelada);
  const canceladas = filtradas.length - ativas.length;
  const somaAtivas = ativas.reduce((acc, n) => acc + Number(n.valor || 0), 0);
  const proxDps = (notasCache.ultimoDps || 0) + 1;
  const geralTip = notasCache.ultimoDpsGeral && notasCache.ultimoDpsGeral !== notasCache.ultimoDps
    ? ` (geral: ${notasCache.ultimoDpsGeral})`
    : "";

  resumo.classList.remove("hidden");
  resumo.innerHTML = `
    <div class="stat"><div class="k">Total (ativas / cancel.)</div><div class="v">${ativas.length} / ${canceladas}</div></div>
    <div class="stat"><div class="k">Valor ativo (todas as páginas)</div><div class="v">R$ ${formatBRL(somaAtivas)}</div></div>
    <div class="stat" title="Baseado na série ${escapeHtml(serieAtual)}${escapeHtml(geralTip)}"><div class="k">Último DPS (série ${escapeHtml(serieAtual)})</div><div class="v">${notasCache.ultimoDps || "—"}</div></div>
    <div class="stat" style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
      <div><div class="k">Próximo DPS</div><div class="v">${proxDps}</div></div>
      <button class="secondary inline" id="usarProxDpsBtn">Usar</button>
    </div>
  `;
  document.getElementById("usarProxDpsBtn").onclick = () => {
    numInput.value = proxDps;
    showToast(`Nº DPS definido para ${proxDps}`, "sucesso");
  };

  if (!filtradas.length) {
    wrap.innerHTML = `<div class="empty">${notas.length ? "Nenhuma nota corresponde aos filtros aplicados." : "Nenhuma nota emitida encontrada."}</div>`;
    pagEl.classList.add("hidden");
    pagEl.innerHTML = "";
    return;
  }

  const totalPaginas = Math.max(1, Math.ceil(filtradas.length / itensPorPagina));
  if (paginaAtual > totalPaginas) paginaAtual = totalPaginas;
  if (paginaAtual < 1) paginaAtual = 1;
  const inicio = (paginaAtual - 1) * itensPorPagina;
  const fim = Math.min(inicio + itensPorPagina, filtradas.length);
  const paginaNotas = filtradas.slice(inicio, fim);

  const rows = paginaNotas.map(n => {
    const chaveCurta = n.chaveAcesso ? `${n.chaveAcesso.slice(0, 8)}…${n.chaveAcesso.slice(-4)}` : "—";
    const badge = n.cancelada
      ? `<span class="badge cancel">Cancelada</span>`
      : `<span class="badge ok">Autorizada</span>`;
    const copyBtn = n.chaveAcesso
      ? `<button class="secondary inline" data-chave="${escapeHtml(n.chaveAcesso)}">Copiar</button>`
      : "";
    const danfseBtn = n.chaveAcesso
      ? `<a class="btn-inline accent" href="/api/danfse/${encodeURIComponent(n.chaveAcesso)}?prod=${isProd()}" target="_blank" rel="noopener">DANFSe</a>`
      : "";
    const xmlBtn = n.chaveAcesso
      ? `<a class="btn-inline" href="/api/xml/${encodeURIComponent(n.chaveAcesso)}?prod=${isProd()}" title="Baixar XML oficial">XML</a>`
      : "";
    const cancelBtn = (!n.cancelada && n.chaveAcesso)
      ? `<button class="inline btn-cancel-row" data-cancel="${escapeHtml(n.chaveAcesso)}">Cancelar</button>`
      : "";
    return `
      <tr class="${n.cancelada ? "cancelada" : ""}">
        <td>${escapeHtml(n.nNFSe || "—")}</td>
        <td>${n.nDPS != null ? escapeHtml(n.nDPS) : "—"}</td>
        <td>${escapeHtml(n.competencia || "—")}</td>
        <td class="tomador" title="${escapeHtml(n.tomadorNome || "")}">${escapeHtml(n.tomadorNome || "—")}</td>
        <td>R$ ${formatBRL(n.valor)}</td>
        <td>${badge}</td>
        <td class="chave-cell"><span class="chave" title="${escapeHtml(n.chaveAcesso)}">${escapeHtml(chaveCurta)}</span> ${copyBtn}${danfseBtn}${xmlBtn}${cancelBtn}</td>
      </tr>
    `;
  }).join("");

  wrap.innerHTML = `
    <table>
      <thead>
        <tr>
          <th>NFSe</th>
          <th>DPS</th>
          <th>Competência</th>
          <th>Cliente / Tomador</th>
          <th>Valor</th>
          <th>Status</th>
          <th>Chave / Ações</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;

  wrap.querySelectorAll("button[data-chave]").forEach(btn => {
    btn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(btn.dataset.chave);
        showToast("Chave de acesso copiada ✓", "sucesso");
      } catch {
        showToast("Não foi possível copiar a chave", "erro");
      }
    };
  });

  wrap.querySelectorAll("button[data-cancel]").forEach(btn => {
    btn.onclick = () => {
      const nota = notasCache.notas.find(n => n.chaveAcesso === btn.dataset.cancel);
      if (nota) abrirModalCancelamento(nota);
    };
  });

  pagEl.classList.remove("hidden");
  pagEl.innerHTML = `
    <div>Mostrando <b>${inicio + 1}–${fim}</b> de <b>${filtradas.length}</b> nota(s)</div>
    <div class="pagination-controls">
      <select id="itensPorPaginaSel" title="Notas por página">
        ${[10, 25, 50, 100].map(q => `<option value="${q}"${q === itensPorPagina ? " selected" : ""}>${q} / página</option>`).join("")}
      </select>
      <button class="secondary inline" id="pagAntBtn"${paginaAtual <= 1 ? " disabled" : ""}>Anterior</button>
      <span>Pág. <b>${paginaAtual}</b> / ${totalPaginas}</span>
      <button class="secondary inline" id="pagProxBtn"${paginaAtual >= totalPaginas ? " disabled" : ""}>Próxima</button>
    </div>
  `;
  document.getElementById("itensPorPaginaSel").onchange = (e) => {
    itensPorPagina = Number(e.target.value) || 10;
    paginaAtual = 1;
    renderNotas();
  };
  document.getElementById("pagAntBtn").onclick = () => {
    if (paginaAtual > 1) { paginaAtual--; renderNotas(); }
  };
  document.getElementById("pagProxBtn").onclick = () => {
    if (paginaAtual < totalPaginas) { paginaAtual++; renderNotas(); }
  };
}

// --- Aba Resumo ---
function renderResumo() {
  const cont = document.getElementById("resumoConteudo");
  const ativas = (notasCache.notas || []).filter(n => !n.cancelada);
  if (!ativas.length) {
    cont.innerHTML = `<div class="table-wrap"><div class="empty">Nenhuma nota autorizada carregada para resumir.</div></div>`;
    return;
  }

  const porMes = new Map();
  const porCliente = new Map();
  let totalGeral = 0;

  for (const n of ativas) {
    const val = Number(n.valor || 0);
    totalGeral += val;
    const mes = String(n.competencia || n.dhEmi || "").slice(0, 7) || "sem-data";
    const cli = n.tomadorNome || "Sem tomador";

    const m = porMes.get(mes) || { mes, qtd: 0, total: 0 };
    m.qtd++;
    m.total += val;
    porMes.set(mes, m);

    const c = porCliente.get(cli) || { cliente: cli, qtd: 0, total: 0 };
    c.qtd++;
    c.total += val;
    porCliente.set(cli, c);
  }

  const meses = Array.from(porMes.values()).sort((a, b) => b.mes.localeCompare(a.mes));
  const clientes = Array.from(porCliente.values()).sort((a, b) => b.total - a.total);
  const maxMes = Math.max(...meses.map(m => m.total), 1);

  const mesesRows = meses.map(m => `
    <tr>
      <td><b>${escapeHtml(m.mes)}</b></td>
      <td>${m.qtd}</td>
      <td>R$ ${formatBRL(m.total)}</td>
      <td style="width:120px;"><div class="bar-bg"><div class="bar-fill" style="width:${(m.total / maxMes * 100).toFixed(1)}%"></div></div></td>
    </tr>
  `).join("");

  const clientesRows = clientes.map(c => {
    const pct = totalGeral > 0 ? (c.total / totalGeral * 100) : 0;
    return `
      <tr>
        <td class="tomador" title="${escapeHtml(c.cliente)}"><b>${escapeHtml(c.cliente)}</b></td>
        <td>${c.qtd}</td>
        <td>R$ ${formatBRL(c.total)}</td>
        <td>${pct.toFixed(1)}%</td>
      </tr>
    `;
  }).join("");

  cont.innerHTML = `
    <div class="summary">
      <div class="stat"><div class="k">Total geral ativo</div><div class="v">R$ ${formatBRL(totalGeral)}</div></div>
      <div class="stat"><div class="k">Notas autorizadas</div><div class="v">${ativas.length}</div></div>
      <div class="stat"><div class="k">Meses com emissão</div><div class="v">${meses.length}</div></div>
      <div class="stat"><div class="k">Clientes ativos</div><div class="v">${clientes.length}</div></div>
    </div>
    <div class="resumo-grid">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Mês</th><th>Qtd</th><th>Total</th><th></th></tr></thead>
          <tbody>${mesesRows}</tbody>
        </table>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Cliente</th><th>Qtd</th><th>Total</th><th>%</th></tr></thead>
          <tbody>${clientesRows}</tbody>
        </table>
      </div>
    </div>
  `;
}

function aplicarFiltrosNotas() {
  paginaAtual = 1;
  if (notasCache.prod === isProd()) renderNotas();
}

filtroInput.oninput = aplicarFiltrosNotas;
filtroDataIniInput.onchange = aplicarFiltrosNotas;
filtroDataFimInput.onchange = aplicarFiltrosNotas;
document.getElementById("limparFiltrosBtn").onclick = () => {
  filtroInput.value = "";
  filtroDataIniInput.value = "";
  filtroDataFimInput.value = "";
  aplicarFiltrosNotas();
};

// --- Emissao ---
function encontrarDuplicataConteudo(notas, { cliente, valor, competencia }) {
  const nomeEsperado = normalizarTexto(CLIENTE_NOMES[cliente] || cliente);
  const valorEsperado = Number(valor).toFixed(2);
  const compEsperada = String(competencia || "").trim();

  return (notas || []).find(n =>
    !n.cancelada &&
    normalizarTexto(n.tomadorNome) === nomeEsperado &&
    Number(n.valor).toFixed(2) === valorEsperado &&
    String(n.competencia || "").trim() === compEsperada
  ) || null;
}

async function emitirUma(payload) {
  try {
    const res = await fetch("/api/emitir", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    return { httpStatus: res.status, ...(await res.json()) };
  } catch (e) {
    return { httpStatus: 0, erro: "Falha de conexao com o servidor: " + e.message };
  }
}

document.getElementById("verificarDpsBtn").onclick = async () => {
  const numeroDps = Number(numInput.value);
  if (!numeroDps || numeroDps <= 0) { saida.textContent = "Informe um Nº DPS válido."; return; }
  saida.textContent = `Consultando DPS #${numeroDps}...`;
  try {
    const res = await fetch(`/api/dps/${numeroDps}?prod=${isProd()}`);
    const data = await res.json();
    saida.textContent = JSON.stringify(data, null, 2);
    if (data.existe) {
      showToast(`DPS #${numeroDps} já foi emitida (chave ${data.chaveAcesso.slice(0, 12)}…)`, "aviso");
    } else if (data.erro) {
      showToast(`Erro ao consultar DPS #${numeroDps}: ${data.erro}`, "erro");
    } else {
      showToast(`DPS #${numeroDps} está disponível (HTTP ${data.httpStatus})`, "sucesso");
    }
  } catch (e) {
    saida.textContent = "Falha ao consultar DPS: " + e.message;
    showToast("Falha de conexão: " + e.message, "erro");
  }
};

document.getElementById("emitirBtn").onclick = async () => {
  const valorNum = parseFloat(document.getElementById("valor").value);
  if (!valorNum || valorNum <= 0) { saida.textContent = "Informe um valor válido."; return; }
  const cliente = document.getElementById("cliente").value;
  const valor = valorNum.toFixed(2);
  const competencia = dataInput.value;
  const numeroDps = Number(numInput.value);
  const prod = isProd();
  const verificar = checkDupInput.checked;

  if (verificar) {
    const cache = await consultarNotas();
    if (cache) {
      const dup = encontrarDuplicataConteudo(cache.notas, { cliente, valor, competencia });
      if (dup) {
        const msg = `Já existe uma NFS-e ativa igual!\n\nNFSe: ${dup.nNFSe}\nDPS: ${dup.nDPS}\nCliente: ${dup.tomadorNome}\nValor: R$ ${formatBRL(dup.valor)}\nCompetência: ${dup.competencia}\n\nDeseja emitir mesmo assim?`;
        if (!confirm(msg)) {
          saida.textContent = JSON.stringify({ canceladoPeloUsuario: true, duplicadaCom: dup }, null, 2);
          showToast(`Emissão cancelada: duplicada da NFSe #${dup.nNFSe}`, "aviso");
          return;
        }
      }
    }
  }

  saida.textContent = `Enviando DPS #${numeroDps}...`;
  const r = await emitirUma({ cliente, valor, competencia, numeroDps, prod, verificarDuplicata: verificar });
  saida.textContent = JSON.stringify(r, null, 2);
  const err = erroDaResposta(r);
  if (err) {
    showToast(`DPS #${numeroDps}: ${err}`, r.duplicada ? "aviso" : "erro");
  } else {
    showToast(`DPS #${numeroDps} autorizada ✓`, "sucesso");
    numInput.value = numeroDps + 1;
  }
};

document.getElementById("emitirLoteBtn").onclick = async () => {
  const rows = Array.from(document.querySelectorAll("#batchRows .batch-row"));
  const items = rows.map(row => ({
    cliente: row.querySelector(".batch-cliente").value,
    moeda: row.querySelector(".batch-moeda").value,
    valorRaw: row.querySelector(".batch-valor").value.trim(),
    competencia: row.querySelector(".batch-data").value || dataInput.value
  })).filter(it => it.valorRaw !== "" && parseFloat(it.valorRaw) > 0);

  if (!items.length) { saida.textContent = "Preencha pelo menos uma nota com valor maior que zero."; return; }
  const prod = isProd();
  const verificar = checkDupInput.checked;
  let notasExistentes = [];

  if (verificar) {
    const cache = await consultarNotas();
    if (!cache) {
      if (!confirm("Não foi possível consultar as notas já emitidas no ADN.\nDeseja continuar mesmo assim (apenas a verificação por Nº DPS na Sefin será feita)?")) {
        return;
      }
    } else {
      notasExistentes = cache.notas;
    }
  }

  let numeroDps = Number(numInput.value);
  const log = [];
  const ptaxCache = {};
  let emitidas = 0;
  let puladas = 0;
  let falhas = 0;

  for (const item of items) {
    const { cliente, moeda, valorRaw, competencia } = item;
    let valor;

    if (moeda === "USD") {
      const usd = parseFloat(valorRaw);
      try {
        if (!ptaxCache[competencia]) {
          ptaxCache[competencia] = await buscarPtax(competencia);
        }
        valor = (usd * ptaxCache[competencia].cotacaoVenda).toFixed(2);
      } catch (e) {
        falhas++;
        showToast(`PTAX (${cliente}): ${e.message}`, "erro");
        log.push({ cliente, moeda, valorRaw, competencia, status: "ptax_erro", erro: e.message });
        continue;
      }
    } else {
      valor = parseFloat(valorRaw).toFixed(2);
    }

    if (verificar && notasExistentes.length) {
      const dup = encontrarDuplicataConteudo(notasExistentes, { cliente, valor, competencia });
      if (dup) {
        puladas++;
        showToast(`Pulada (${cliente} R$ ${valor}): já emitida na NFSe #${dup.nNFSe} (DPS #${dup.nDPS})`, "aviso");
        log.push({ cliente, valor, competencia, status: "duplicada_pulada", nfseExistente: dup.nNFSe, dpsExistente: dup.nDPS, chaveAcesso: dup.chaveAcesso });
        continue;
      }
    }

    saida.textContent = `Emitindo DPS #${numeroDps} (${cliente} - R$ ${valor})...`;
    const r = await emitirUma({ cliente, valor, competencia, numeroDps, prod, verificarDuplicata: verificar });
    const err = erroDaResposta(r);
    if (err) {
      if (r.duplicada) {
        puladas++;
        showToast(`DPS #${numeroDps} (${cliente}): já emitida`, "aviso");
        log.push({ dps: numeroDps, cliente, valor, competencia, status: "dps_duplicada", chaveAcesso: r.chaveAcesso, resp: r.erro });
      } else {
        falhas++;
        showToast(`DPS #${numeroDps} (${cliente}): ${err}`, "erro");
        log.push({ dps: numeroDps, cliente, valor, competencia, status: r.httpStatus, resp: r.data || r.erro });
      }
    } else {
      emitidas++;
      notasExistentes.push({
        tomadorNome: CLIENTE_NOMES[cliente] || cliente,
        valor,
        competencia,
        nDPS: numeroDps,
        cancelada: false
      });
      log.push({ dps: numeroDps, cliente, valor, competencia, status: r.httpStatus, resp: r.data || r.erro });
    }
    numeroDps++;
  }

  numInput.value = numeroDps;
  saida.textContent = JSON.stringify(log, null, 2);
  showToast(`${emitidas} autorizada(s), ${puladas} pulada(s), ${falhas} falha(s)`, falhas ? "erro" : (puladas && !emitidas ? "aviso" : "sucesso"));
};

carregarClientes();
verificarStatus();
