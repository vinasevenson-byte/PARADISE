#!/usr/bin/env bash
# Instalador automático do PARADISE Node.js Agent como serviço systemd na VM Linux (Google Cloud / Ubuntu / Debian)
#
# Uso recomendado (a chave NÃO aparece na lista de processos nem no histórico do shell):
#   ./install-systemd.sh https://seu-servidor:8085            # a chave será pedida de forma oculta
#   PARADISE_API_KEY=... ./install-systemd.sh https://seu-servidor:8085 [VM_NAME]
#
# Forma legada (ainda aceita, mas desaconselhada): ./install-systemd.sh <URL> <API_KEY> [VM_NAME]
set -euo pipefail

PARADISE_SERVER_URL="${1:-${PARADISE_SERVER_URL:-http://SEU_SERVIDOR_JAVA:8085}}"
INSTALL_DIR="/opt/paradise-agent"
CONFIG_DIR="/etc/paradise-agent"
ENV_FILE="$CONFIG_DIR/env"
SERVICE_USER="paradise"

# Compatibilidade: chave no 2º argumento (visível em `ps` e no histórico do shell)
if [ -n "${2:-}" ]; then
  echo "AVISO: passar a API key como argumento a expõe na lista de processos e no histórico do shell." >&2
  echo "       Prefira: PARADISE_API_KEY=... $0 <URL> [VM_NAME]  (ou deixe que o script pergunte)." >&2
  PARADISE_API_KEY="$2"
  VM_NAME="${3:-$(hostname)}"
else
  PARADISE_API_KEY="${PARADISE_API_KEY:-}"
  VM_NAME="${3:-${VM_NAME:-$(hostname)}}"
fi

if [ -z "$PARADISE_API_KEY" ]; then
  if [ -t 0 ]; then
    read -r -s -p "PARADISE API Key (X-Paradise-Key): " PARADISE_API_KEY
    echo
  else
    read -r PARADISE_API_KEY || true
  fi
fi
if [ -z "$PARADISE_API_KEY" ]; then
  echo "ERRO: PARADISE_API_KEY é obrigatória (o agente não inicia sem ela)." >&2
  exit 1
fi

# Impede quebra do EnvironmentFile (aspas, barras invertidas ou quebras de linha)
for value in "$PARADISE_SERVER_URL" "$PARADISE_API_KEY" "$VM_NAME"; do
  case "$value" in
    *\"*|*\\*|*$'\n'*|*$'\r'*)
      echo "ERRO: valores não podem conter aspas, barras invertidas ou quebras de linha." >&2
      exit 1
      ;;
  esac
done

NODE_BIN="$(command -v node || true)"
if [ -z "$NODE_BIN" ]; then
  echo "ERRO: 'node' não encontrado no PATH. Instale o Node.js (>= 18) antes de continuar." >&2
  exit 1
fi
case "$NODE_BIN" in
  /home/*|/root/*)
    echo "AVISO: o Node.js está em $NODE_BIN (pasta pessoal, ex.: nvm)." >&2
    echo "       O usuário '$SERVICE_USER' pode não ter acesso a ele; prefira um Node.js instalado no sistema (/usr/bin/node)." >&2
    ;;
esac

echo "==> Instalando PARADISE Agent em $INSTALL_DIR (VM: $VM_NAME)..."

if ! id -u "$SERVICE_USER" >/dev/null 2>&1; then
  echo "==> Criando usuário de sistema '$SERVICE_USER'..."
  sudo useradd -r -s /usr/sbin/nologin -d /nonexistent -M "$SERVICE_USER" 2>/dev/null \
    || sudo useradd -r -s /usr/sbin/nologin "$SERVICE_USER"
fi

sudo mkdir -p "$INSTALL_DIR"
sudo cp -r dist package.json "$INSTALL_DIR/"
sudo chown -R root:root "$INSTALL_DIR"
sudo chmod -R a+rX,go-w "$INSTALL_DIR"

# Credenciais ficam fora do arquivo de unit (que é legível por todos): 0600 root
sudo mkdir -p "$CONFIG_DIR"
sudo chmod 0755 "$CONFIG_DIR"
(
  umask 077
  printf 'PARADISE_SERVER_URL="%s"\nPARADISE_API_KEY="%s"\nVM_NAME="%s"\nPARADISE_INTERVAL_SECONDS=60\n' \
    "$PARADISE_SERVER_URL" "$PARADISE_API_KEY" "$VM_NAME" \
    | sudo tee "$ENV_FILE" > /dev/null
)
sudo chown root:root "$ENV_FILE"
sudo chmod 0600 "$ENV_FILE"

cat <<EOF | sudo tee /etc/systemd/system/paradise-agent.service > /dev/null
[Unit]
Description=PARADISE Cloud VM Disk & Health Monitor Agent (Node.js)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$SERVICE_USER
WorkingDirectory=$INSTALL_DIR
EnvironmentFile=$ENV_FILE
ExecStart=$NODE_BIN $INSTALL_DIR/dist/index.js
Restart=always
RestartSec=10
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=read-only
PrivateTmp=yes

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable paradise-agent
sudo systemctl restart paradise-agent
sudo systemctl status paradise-agent --no-pager || true
echo "==> Pronto! Sua VM agora reporta uso de disco a cada 60s para o PARADISE!"
echo "    Credenciais em $ENV_FILE (0600 root). Para alterar: sudo nano $ENV_FILE && sudo systemctl restart paradise-agent"
