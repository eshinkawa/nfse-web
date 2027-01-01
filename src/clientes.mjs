import fs from "node:fs";
import { CONFIG } from "./config.mjs";

export function loadClientes() {
  if (!fs.existsSync(CONFIG.CLIENTES_PATH)) {
    const seed = fs.existsSync(CONFIG.CLIENTES_EXAMPLE_PATH)
      ? fs.readFileSync(CONFIG.CLIENTES_EXAMPLE_PATH, "utf-8")
      : "{}";
    fs.writeFileSync(CONFIG.CLIENTES_PATH, seed, "utf-8");
    return JSON.parse(seed);
  }
  return JSON.parse(fs.readFileSync(CONFIG.CLIENTES_PATH, "utf-8"));
}

export function saveClientes(clientes) {
  fs.writeFileSync(CONFIG.CLIENTES_PATH, JSON.stringify(clientes, null, 2), "utf-8");
}

export function normalizeClienteId(id) {
  return String(id || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
}

export function validateClientePayload(raw) {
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
