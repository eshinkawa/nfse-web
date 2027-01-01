import fs from "node:fs";
import forge from "node-forge";
import { SignedXml } from "xml-crypto";
import { CONFIG } from "./config.mjs";

export function loadPfx() {
  if (!fs.existsSync(CONFIG.PFX_PATH)) {
    throw new Error(`Arquivo ${CONFIG.PFX_PATH} nao encontrado. Defina PFX_PATH ou coloque cert.pfx na raiz do projeto.`);
  }
  return fs.readFileSync(CONFIG.PFX_PATH);
}

export function loadCertAndKey(pfxBuffer, password = CONFIG.PFX_PASSWORD) {
  const asn1 = forge.asn1.fromDer(pfxBuffer.toString("binary"));
  const p12 = forge.pkcs12.pkcs12FromAsn1(asn1, password);
  const keyBag = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag]?.[0];
  const certBag = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag]?.[0];
  if (!keyBag?.key || !certBag?.cert) {
    throw new Error("Nao foi possivel extrair chave/certificado do cert.pfx. Confira a senha.");
  }
  return {
    privateKeyPem: forge.pki.privateKeyToPem(keyBag.key),
    certificatePem: forge.pki.certificateToPem(certBag.cert)
  };
}

export function signXml(xml, id, pfxBuffer, password = CONFIG.PFX_PASSWORD) {
  const { privateKeyPem, certificatePem } = loadCertAndKey(pfxBuffer, password);
  const sig = new SignedXml({
    privateKey: privateKeyPem,
    publicCert: certificatePem,
    signatureAlgorithm: "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256",
    canonicalizationAlgorithm: "http://www.w3.org/TR/2001/REC-xml-c14n-20010315"
  });
  sig.addReference({
    xpath: `//*[@Id='${id}']`,
    digestAlgorithm: "http://www.w3.org/2001/04/xmlenc#sha256",
    transforms: [
      "http://www.w3.org/2000/09/xmldsig#enveloped-signature",
      "http://www.w3.org/TR/2001/REC-xml-c14n-20010315"
    ]
  });
  sig.computeSignature(xml, { location: { reference: `//*[@Id='${id}']`, action: "after" } });
  return sig.getSignedXml();
}
