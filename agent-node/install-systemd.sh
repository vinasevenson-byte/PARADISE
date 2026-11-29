#!/usr/bin/env bash
# Instalador automático do PARADISE Node.js Agent como serviço systemd na VM Linux (Google Cloud / Ubuntu / Debian)
set -euo pipefail

PARADISE_SERVER_URL="${1:-http://SEU_SERVIDOR_JAVA:8085}"
PARADISE_API_KEY="${2:-}"
VM_NAME="${3:-$(hostname)}"
INSTALL_DIR="/opt/paradise-agent"

echo "==> Instalando PARADISE Agent em $INSTALL_DIR (VM: $VM_NAME)..."
sudo mkdir -p "$INSTALL_DIR"
sudo cp -r dist package.json "$INSTALL_DIR/"

cat <<EOF | sudo tee /etc/systemd/system/paradise-agent.service > /dev/null
[Unit]
Description=PARADISE Cloud VM Disk & Health Monitor Agent (Node.js)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$INSTALL_DIR
Environment="PARADISE_SERVER_URL=$PARADISE_SERVER_URL"
Environment="PARADISE_API_KEY=$PARADISE_API_KEY"
Environment="VM_NAME=$VM_NAME"
Environment="PARADISE_INTERVAL_SECONDS=60"
ExecStart=$(which node) $INSTALL_DIR/dist/index.js
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now paradise-agent
sudo systemctl status paradise-agent --no-pager
echo "==> Pronto! Sua VM agora reporta uso de disco a cada 60s para o PARADISE!"
