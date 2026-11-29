# PROJETO PARADISE — Hub de Projetos + Monitor de VMs Cloud (React + Java + Node.js)

> **URL Oficial (Produção — Vercel):** https://paradise-sepia-two.vercel.app/  
> **Repositório GitHub:** https://github.com/vinasevenson-byte/PARADISE

Sistema pessoal multi-computador para:
1. **Acessar e baixar seus projetos de qualquer computador** (GitHub, GitLab, Vercel, Firebase e Google Cloud) com **Cofre de `.env` criptografado ponta-a-ponta (AES-256-GCM)** e **CLI portátil (`paradise`)**.
2. **Monitorar suas VMs no Google Cloud e alertar automaticamente sobre DISCO CHEIO**, RAM alta, CPU alta ou VM offline — enviando notificações reais para **Discord, Telegram, Slack ou Webhook** antes que a VM trave!

---

## Arquitetura (React + Java + Node.js)

```text
PARADISE/
├── web/            # [React + TypeScript + Tailwind] Dashboard Web (Projetos + VMs & Alertas + Cofre E2EE + Contas/SSH)
├── server-java/    # [Java 21/25] Motor de Monitoramento & Alertas (HTTP API :8085, Watchdog de VM Offline, Notificador Discord/Telegram/Slack)
├── agent-node/     # [Node.js] Agente leve para VMs Cloud (coleta disco df, RAM, CPU, top pastas pesadas + instalador systemd)
├── cli/            # [Node.js] CLI portátil `paradise` (list, clone, sync, open, env pull/push, vms, doctor)
├── firebase.json   # Firebase Hosting + Firestore
└── firestore.rules # Regras de segurança multi-tenant por usuário
```

---

## Como rodar tudo localmente agora

### 1. Instalar dependências e compilar tudo
```powershell
npm install
npm run build
npm run build:java
```

### 2. Iniciar o Backend Java (Monitor & Alert Engine na porta `8085`)
```powershell
npm run start:java
```

### 3. Iniciar o Dashboard React (porta `5173`)
```powershell
npm run dev
```
Abra `http://localhost:5173` e acesse a aba **VMs & Alertas**!

### 4. Testar o Agente Node.js imediatamente (envia disco real deste PC para o servidor Java)
```powershell
npm run agent:once
```
Ou clique no botão **"Simular Disco Cheio (94%)"** no Dashboard React para ver o alerta de emergência funcionando na hora!

### 5. Instalar o Agente na sua VM do Google Cloud (24/7 com `systemd`)
Na sua VM Linux do Google Cloud, copie a pasta `agent-node/` (ou clone este repo) e rode:
```bash
cd agent-node
npm install && npm run build
bash install-systemd.sh "https://SEU_SERVIDOR_JAVA_CLOUD_RUN" "SUA_CHAVE_SECRETA" "$(hostname)"
```
> O `server-java/Dockerfile` está pronto para subir gratuitamente no **Google Cloud Run** ou em uma VM dedicada com `PARADISE_API_KEY` configurada!

---

## Comandos do CLI Portátil (`paradise`)

Ative o comando globalmente:
```powershell
npm run link:cli
```

Comandos principais:
```powershell
paradise init                         # Configura conexão Firebase + workspace local
paradise login                        # Login na conta Firebase
paradise list                         # Lista projetos do hub + status local
paradise clone <slug> --env --code    # Clona, aplica git config, restaura .env e abre VS Code
paradise sync                         # Atualiza (git pull) todos os repos clonados
paradise open <slug> --vercel         # Abre GitHub/GitLab/Vercel/Firebase/GCP/Produção
paradise env push <slug>              # Criptografa e sobe .env pro cofre
paradise env pull <slug>              # Baixa e descriptografa .env na pasta do projeto
paradise vms                          # Mostra uso de disco e alertas das VMs no terminal
paradise doctor                       # Diagnostica Git, SSH, Node, VS Code, gh, gcloud, firebase
```

---

## Testes automatizados

```powershell
npm test
```
Executa:
- Testes de criptografia E2EE + interoperabilidade Web Crypto <-> Node Crypto (`cli`)
- Testes do coletor de discos Linux/Windows (`agent-node`)
- Testes do motor de alertas de disco cheio, escalonamento, cooldown e VM offline (`server-java`)
