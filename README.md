# Emissor NFS-e Web (Exportação)

Interface web local em Node.js modular (zero build step, apenas 2 dependências) para emissão de **NFS-e Nacional** (exportação de serviços) diretamente via mTLS com certificado digital A1 (`.pfx`).

## Capturas de tela

*(Dados e CNPJ fictícios usados nas demonstrações abaixo.)*

### Notas emitidas (consulta ADN)
![Notas emitidas](docs/emitidas.png)

### Emissão em lote
![Emissão em lote](docs/lote.png)

### Gerenciamento de clientes
![Cadastro de clientes](docs/clientes.png)

## Funcionalidades

- **Emissão individual e em lote** (homologação e produção).
- **Cotação USD → BRL automática (PTAX do Banco Central)** no modo individual e no lote (`cliente, USD 1500.00, 2026-12-31`).
- **Consulta de notas emitidas no ADN** com **cache incremental local** (`cache-notas-*.json`, buscando apenas novos NSUs nas próximas consultas) + opção de **Sync completo**.
- **Próximo DPS pela série atual (`SERIE`)**, ignorando sequências antigas/canceladas de outras séries.
- **Filtro por texto e intervalo de datas (competência)** + **paginação** (`10`, `25`, `50`, `100` por página) + **soma de todas as notas ativas** de todas as páginas.
- **DANFSe (impressão / PDF) e download de XML oficial** por nota (obtidos diretamente da Sefin, já que `adn.nfse.gov.br/danfse` foi desativado na NT 008).
- **Exportação para o contador:** **Exportar CSV** (UTF-8 com BOM) e **Baixar XMLs (ZIP)** (gerado em Node puro, zero dependências extras).
- **Resumo por mês e por cliente** (aba **Resumo**, considerando apenas notas autorizadas).
- **Cancelamento de NFS-e pela interface** (evento `e101101` assinado, motivo, justificativa ≥ 15 caracteres e dupla confirmação).
- **Proteção contra duplicatas em 2 camadas** (por Nº DPS na Sefin + por cliente/valor/competência no ADN).
- **Cadastro de clientes (CRUD)** salvo localmente em `clientes.json`.
- **Carregamento automático de `.env`** (zero dependências) + **banner de validação** do certificado `.pfx` e configuração.

## Estrutura do projeto

```text
server.mjs          # Roteador HTTP local
src/
  config.mjs        # Leitor de .env e constantes
  cert.mjs          # Leitura do .pfx e assinatura XMLDSIG
  xml.mjs           # Utilitarios XML, gzip/base64 e formatadores
  clientes.mjs      # CRUD e validacao de clientes.json
  dps.mjs           # Builders XML de DPS e evento de cancelamento (e101101)
  sefin.mjs         # Cliente mTLS para Sefin Nacional
  adn.mjs           # Sync ADN com cache incremental e resumos
  danfse.mjs        # Parser completo e renderizacao A4 do DANFSe
  ptax.mjs          # Cotacao USD/BRL oficial (API Olinda / Banco Central)
  export.mjs        # Geracao de CSV e ZIP puro em Node.js
public/
  index.html        # Interface web
  styles.css        # Tema escuro responsivo
  app.js            # Logica client-side
```

## Pré-requisitos

- Node.js 18+
- Certificado digital **e-CNPJ A1** (`.pfx`)
- Empresa habilitada no Emissor Nacional de NFS-e

## Como configurar e rodar

1. Instale as dependências:
   ```bash
   npm install
   ```

2. Copie `.env.example` para `.env` e preencha seus dados:
   ```bash
   cp .env.example .env
   ```

3. Coloque seu certificado digital na raiz do projeto (ex.: `./cert.pfx`) e execute:
   ```bash
   npm start
   ```

4. Acesse `http://localhost:3000`.

Na primeira execução, o servidor cria `clientes.json` automaticamente a partir de `clientes.example.json`. Edite ou adicione seus clientes pela aba **Clientes**.

## Segurança

> **Nunca** versione seu certificado (`*.pfx`, `*.p12`, `*.pem`, `*.key`), `.env`, `clientes.json` ou `cache-notas-*.json`. Todos já estão listados no `.gitignore`.

## Licença

MIT
