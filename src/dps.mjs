import { CONFIG, makeDpsId, requireCnpj } from "./config.mjs";
import { loadClientes } from "./clientes.mjs";
import { escapeXml, nowBrtIso } from "./xml.mjs";

export function buildDpsXml({ cliente, valor, competencia, numeroDps, prod }) {
  const cnpj = requireCnpj();
  const clientes = loadClientes();
  const c = clientes[cliente];
  if (!c) throw new Error(`Cliente desconhecido: ${cliente}`);

  const tpAmb = prod ? "1" : "2";
  const serie = CONFIG.SERIE;
  const id = makeDpsId(numeroDps, serie);
  const dhEmi = nowBrtIso();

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
    ? `<cTribNac>${escapeXml(CONFIG.C_TRIB_NAC)}</cTribNac>
        <cNBS>${escapeXml(CONFIG.C_NBS)}</cNBS>
        <xDescServ>${xDescServ}</xDescServ>`
    : `<cTribNac>${escapeXml(CONFIG.C_TRIB_NAC)}</cTribNac>
        <xDescServ>${xDescServ}</xDescServ>
        <cNBS>${escapeXml(CONFIG.C_NBS)}</cNBS>`;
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
    <cLocEmi>${CONFIG.C_LOC_EMI}</cLocEmi>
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
          <pTotTribSN>${escapeXml(CONFIG.P_TOT_TRIB_SN)}</pTotTribSN>
        </totTrib>
      </trib>
    </valores>
  </infDPS>
</DPS>`
  };
}

export function buildEventoCancelamentoXml({ chaveAcesso, cMotivo = "1", xMotivo, prod }) {
  const cnpj = requireCnpj();
  const motivoLimpo = String(xMotivo || "").trim();
  if (motivoLimpo.length < 15) {
    throw new Error("A justificativa de cancelamento deve ter pelo menos 15 caracteres.");
  }
  const tpAmb = prod ? "1" : "2";
  const versao = prod ? "1.00" : "1.01";
  const id = `PRE${chaveAcesso}101101001`;
  const dhEvento = nowBrtIso();
  const cod = ["1", "2", "9"].includes(String(cMotivo)) ? String(cMotivo) : "1";

  return {
    id,
    xml: `<?xml version="1.0" encoding="UTF-8"?>
<pedRegEvento xmlns="http://www.sped.fazenda.gov.br/nfse" versao="${versao}">
  <infPedReg Id="${id}">
    <tpAmb>${tpAmb}</tpAmb>
    <verAplic>1.00</verAplic>
    <dhEvento>${dhEvento}</dhEvento>
    <CNPJAutor>${cnpj}</CNPJAutor>
    <chNFSe>${escapeXml(chaveAcesso)}</chNFSe>
    <nPedRegEvento>1</nPedRegEvento>
    <e101101>
      <xDesc>Cancelamento de NFS-e</xDesc>
      <cMotivo>${cod}</cMotivo>
      <xMotivo>${escapeXml(motivoLimpo)}</xMotivo>
    </e101101>
  </infPedReg>
</pedRegEvento>`
  };
}
