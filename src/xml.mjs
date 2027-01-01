import zlib from "node:zlib";

export function escapeXml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function decodeGzipBase64(b64) {
  if (!b64 || typeof b64 !== "string") return "";
  try {
    return zlib.gunzipSync(Buffer.from(b64, "base64")).toString("utf-8");
  } catch {
    return "";
  }
}

export function gzipBase64(str) {
  return zlib.gzipSync(Buffer.from(str, "utf-8")).toString("base64");
}

export function extractTag(xml, tag, scope) {
  const src = scope || xml;
  if (!src) return null;
  const re = new RegExp(`<(?:[\\w-]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${tag}>`, "i");
  const m = src.match(re);
  return m ? m[1].trim() : null;
}

export function extractBlock(xml, tag) {
  if (!xml) return null;
  const re = new RegExp(`<(?:[\\w-]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${tag}>`, "i");
  const m = xml.match(re);
  return m ? m[1] : null;
}

export function formatCnpjCpf(doc) {
  const d = String(doc || "").replace(/\D/g, "");
  if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
  if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
  return doc || "—";
}

export function formatMoneyBr(v) {
  const n = Number(v || 0);
  return n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatDateTimeBr(iso) {
  if (!iso) return "—";
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2}))?/);
  if (!m) return String(iso);
  return m[4] ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}:${m[6]}` : `${m[3]}/${m[2]}/${m[1]}`;
}

export function nowBrtIso() {
  return new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 19) + "-03:00";
}
