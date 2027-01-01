import fs from "node:fs";
import path from "node:path";

/**
 * Carrega variaveis de um arquivo .env local sem sobrescrever variaveis ja definidas no ambiente.
 * Zero dependencias externas.
 */
export function loadEnvFile(envPath = "./.env") {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, "utf-8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadEnvFile();

export const CONFIG = {
  PORT: Number(process.env.PORT || 3000),
  PFX_PATH: process.env.PFX_PATH || "./cert.pfx",
  PFX_PASSWORD: process.env.PFX_PASSWORD || "",
  CLIENTES_PATH: process.env.CLIENTES_PATH || "./clientes.json",
  CLIENTES_EXAMPLE_PATH: "./clientes.example.json",
  CACHE_DIR: process.env.CACHE_DIR || ".",
  CNPJ: (process.env.CNPJ || "").replace(/\D/g, ""),
  C_LOC_EMI: (process.env.C_LOC_EMI || "3550308").replace(/\D/g, ""),
  SERIE: String(process.env.SERIE || "00001").padStart(5, "0"),
  C_TRIB_NAC: process.env.C_TRIB_NAC || "010701",
  C_NBS: process.env.C_NBS || "115013000",
  P_TOT_TRIB_SN: process.env.P_TOT_TRIB_SN || "3.05"
};

export function requireCnpj() {
  if (!/^\d{14}$/.test(CONFIG.CNPJ)) {
    throw new Error("Configure a variavel CNPJ com os 14 digitos do prestador (no .env ou via env var).");
  }
  return CONFIG.CNPJ;
}

export function makeDpsId(numeroDps, serie = CONFIG.SERIE) {
  const cnpj = requireCnpj();
  const seriePadded = String(serie).padStart(5, "0");
  const nDpsPadded = String(numeroDps).padStart(15, "0");
  return `DPS${CONFIG.C_LOC_EMI}2${cnpj}${seriePadded}${nDpsPadded}`;
}

export function getSefinHost(prod) {
  return prod ? "sefin.nfse.gov.br" : "sefin.producaorestrita.nfse.gov.br";
}

export function getAdnHost(prod) {
  return prod ? "adn.nfse.gov.br" : "adn.producaorestrita.nfse.gov.br";
}

export function getCachePath(prod) {
  const env = prod ? "prod" : "homolog";
  return path.join(CONFIG.CACHE_DIR, `cache-notas-${env}.json`);
}
