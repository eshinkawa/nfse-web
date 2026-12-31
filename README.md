# Emissor NFS-e Web (Exportação)

Interface web local em Node.js para emissão de **NFS-e Nacional** (exportação de serviços) diretamente via mTLS com certificado digital A1 (`.pfx`), sem dependências de banco de dados ou frameworks.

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
- **Consulta de notas emitidas no ADN** (`GET /contribuintes/DFe/{NSU}` com paginação por NSU, detecção de eventos de cancelamento, filtro e botão para copiar chave de acesso).
- **Proteção contra duplicatas em 2 camadas**:
  1. **Por Nº DPS** na Sefin (`GET /SefinNacional/dps/{id}`) antes de enviar cada nota (retorna HTTP `409`).
  2. **Por conteúdo** (cliente + valor + competência) comparando contra notas ativas já emitidas no ADN (pula duplicatas no lote e pede confirmação no modo individual).
- **Cadastro de clientes (CRUD)** salvo localmente em `clientes.json` (adicionar, editar e excluir pela interface).
- **Suporte aos leiautes 1.00 (produção) e 1.02 (homologação / NT 009)**.

## Pré-requisitos

- Node.js 18+
- Certificado digital **e-CNPJ A1** (`.pfx`)
- Empresa habilitada no Emissor Nacional de NFS-e

## Como configurar e rodar

1. Instale as dependências:
   ```bash
   npm install
   ```

2. Coloque seu certificado digital na raiz do projeto (ex.: `./cert.pfx`) e configure as variáveis de ambiente (veja `.env.example`):
   ```bash
   CNPJ="00000000000000" \
   C_LOC_EMI="3550308" \
   PFX_PASSWORD="sua-senha" \
   npm start
   ```

3. Acesse `http://localhost:3000`.

Na primeira execução, o servidor cria `clientes.json` automaticamente a partir de `clientes.example.json`. Edite ou adicione seus clientes pela aba **Clientes**.

## Segurança

> **Nunca** versione seu certificado (`*.pfx`, `*.p12`, `*.pem`, `*.key`), senhas ou o arquivo `clientes.json`. Todos já estão listados no `.gitignore`.

## Variáveis de ambiente

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `CNPJ` | — (obrigatório) | CNPJ do prestador (14 dígitos, apenas números) |
| `C_LOC_EMI` | `3550308` | Código IBGE do município emissor (ex.: São Paulo = `3550308`) |
| `SERIE` | `00001` | Série da DPS |
| `PFX_PATH` | `./cert.pfx` | Caminho para o certificado digital A1 |
| `PFX_PASSWORD` | `""` | Senha do certificado digital |
| `C_TRIB_NAC` | `010701` | Código de tributação nacional |
| `C_NBS` | `115013000` | Código NBS |
| `P_TOT_TRIB_SN` | `3.05` | Percentual aproximado de tributos (Simples Nacional) |
| `PORT` | `3000` | Porta HTTP local |

## Licença

MIT
