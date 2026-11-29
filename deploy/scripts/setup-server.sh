#!/usr/bin/env bash
# ==============================================================================
# AI Club Website - Server Setup Script (Ubuntu 24.04)
# ==============================================================================
# Description: Automated server provisioning for the AI Club production stack.
# Installs core dependencies, Node.js 22.x, PostgreSQL, Nginx, UFW firewall,
# Fail2ban, and Certbot. Sets up users, permissions, and log rotation.
#
# Usage:
#   sudo ./setup-server.sh
# ==============================================================================

set -Eeuo pipefail

# ------------------------------------------------------------------------------
# Configurable Variables
# ------------------------------------------------------------------------------
readonly APP_USER="aiclub"
readonly APP_GROUP="aiclub"
readonly APP_BASE_DIR="/srv/ai-club"
readonly APP_LOG_DIR="/var/log/ai-club"
readonly APP_CONFIG_DIR="/etc/ai-club"
readonly NODE_MAJOR="22"

# ------------------------------------------------------------------------------
# Pre-flight Checks
# ------------------------------------------------------------------------------
if [[ "${EUID}" -ne 0 ]]; then
    echo "ERROR: This provisioning script must be run as root (use sudo)." >&2
    exit 1
fi

echo "======================================================================"
echo " Starting AI Club Website Server Setup on Ubuntu 24.04"
echo "======================================================================"

# Prevent interactive prompts during apt package installation
export DEBIAN_FRONTEND=noninteractive

# ------------------------------------------------------------------------------
# 1. System Package Updates & Prerequisites
# ------------------------------------------------------------------------------
echo "==> [1/7] Updating apt package indices and installing base utilities..."
apt-get update -y
apt-get install -y -qq \
    curl \
    gnupg \
    git \
    nginx \
    postgresql \
    postgresql-contrib \
    fail2ban \
    ufw \
    certbot \
    python3-certbot-nginx \
    ca-certificates \
    lsb-release

# ------------------------------------------------------------------------------
# 2. Node.js 22.x Installation via NodeSource
# ------------------------------------------------------------------------------
echo "==> [2/7] Configuring NodeSource repository for Node.js ${NODE_MAJOR}.x..."
if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | cut -d. -f1 | tr -d 'v')" != "${NODE_MAJOR}" ]]; then
    mkdir -p /etc/apt/keyrings
    curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | \
        gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg

    echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_${NODE_MAJOR}.x nodistro main" | \
        tee /etc/apt/sources.list.d/nodesource.list

    apt-get update -y
    apt-get install -y -qq nodejs
fi
echo "Node.js installed: $(node -v) (npm $(npm -v))"

# ------------------------------------------------------------------------------
# 3. Create System Service User & Group
# ------------------------------------------------------------------------------
echo "==> [3/7] Setting up dedicated system user and group (${APP_USER})..."
if ! getent group "${APP_GROUP}" >/dev/null 2>&1; then
    groupadd --system "${APP_GROUP}"
    echo "Created system group: ${APP_GROUP}"
fi

if ! id -u "${APP_USER}" >/dev/null 2>&1; then
    useradd --system \
        --gid "${APP_GROUP}" \
        --no-create-home \
        --shell /usr/sbin/nologin \
        --comment "AI Club Service User" \
        "${APP_USER}"
    echo "Created system user: ${APP_USER}"
fi

# ------------------------------------------------------------------------------
# 4. Create Directory Hierarchy and Set Permissions
# ------------------------------------------------------------------------------
echo "==> [4/7] Creating application directories and configuring permissions..."
mkdir -p "${APP_BASE_DIR}/current"
mkdir -p "${APP_BASE_DIR}/storage"
mkdir -p "${APP_BASE_DIR}/backups"
mkdir -p "${APP_LOG_DIR}"
mkdir -p "${APP_CONFIG_DIR}"
mkdir -p /var/www/certbot

# Set directory ownership
chown -R "${APP_USER}:${APP_GROUP}" "${APP_BASE_DIR}"
chown -R "${APP_USER}:${APP_GROUP}" "${APP_LOG_DIR}"
chown root:"${APP_GROUP}" "${APP_CONFIG_DIR}"
chown -R www-data:www-data /var/www/certbot

# Strict permission policy:
# - Base / current: 755 (read/execute by web/system)
# - Storage: 750 (restricted to application user and group)
# - Backups: 700 (strictly restricted to application user)
# - Config: 750 (root owned, readable by aiclub group for systemd environment files)
# - Logs: 750 (readable by group)
chmod 755 "${APP_BASE_DIR}"
chmod 755 "${APP_BASE_DIR}/current"
chmod 750 "${APP_BASE_DIR}/storage"
chmod 700 "${APP_BASE_DIR}/backups"
chmod 750 "${APP_LOG_DIR}"
chmod 750 "${APP_CONFIG_DIR}"

# ------------------------------------------------------------------------------
# 5. Firewall Configuration (UFW)
# ------------------------------------------------------------------------------
echo "==> [5/7] Configuring UFW firewall rules..."
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp comment 'SSH'
ufw allow 80/tcp comment 'HTTP'
ufw allow 443/tcp comment 'HTTPS'
ufw --force enable

# ------------------------------------------------------------------------------
# 6. Intrusion Prevention (Fail2ban)
# ------------------------------------------------------------------------------
echo "==> [6/7] Configuring Fail2ban jails..."
cat << 'EOF' > /etc/fail2ban/jail.d/ai-club.local
[sshd]
enabled = true
port = ssh
filter = sshd
maxretry = 5
findtime = 600
bantime = 3600

[nginx-http-auth]
enabled = true
port = http,https
filter = nginx-http-auth
maxretry = 5
findtime = 600
bantime = 3600

[nginx-botsearch]
enabled = true
port = http,https
filter = nginx-botsearch
maxretry = 3
findtime = 600
bantime = 7200
EOF

systemctl enable fail2ban
systemctl restart fail2ban

# ------------------------------------------------------------------------------
# 7. Log Rotation Configuration
# ------------------------------------------------------------------------------
echo "==> [7/7] Setting up logrotate for ${APP_LOG_DIR}/*.log..."
cat << EOF > /etc/logrotate.d/ai-club
${APP_LOG_DIR}/*.log {
    daily
    missingok
    rotate 14
    compress
    delaycompress
    notifempty
    create 0640 ${APP_USER} ${APP_GROUP}
    sharedscripts
    postrotate
        systemctl kill -s HUP --kill-who=main ai-club 2>/dev/null || true
    endscript
}
EOF

# Ensure systemd services and timer can be linked
systemctl daemon-reload

echo "======================================================================"
echo " Server Provisioning Complete!"
echo "======================================================================"
echo "Next Steps:"
echo " 1. Configure production environment file at ${APP_CONFIG_DIR}/production.env"
echo "    (Example: cp .env.example ${APP_CONFIG_DIR}/production.env && chmod 640 ${APP_CONFIG_DIR}/production.env)"
echo " 2. Run PostgreSQL initialization:"
echo "    sudo deploy/scripts/setup-postgresql.sh"
echo " 3. Copy systemd units and timer:"
echo "    sudo cp deploy/systemd/ai-club.service /etc/systemd/system/"
echo "    sudo cp deploy/systemd/ai-club-backup.service /etc/systemd/system/"
echo "    sudo cp deploy/systemd/ai-club-backup.timer /etc/systemd/system/"
echo "    sudo systemctl daemon-reload"
echo "    sudo systemctl enable --now ai-club-backup.timer"
echo " 4. Configure Nginx and obtain SSL certificates:"
echo "    sudo cp deploy/nginx/ai-club.conf /etc/nginx/sites-available/ai-club.conf"
echo "    sudo ln -sf /etc/nginx/sites-available/ai-club.conf /etc/nginx/sites-enabled/"
echo "    # Replace YOUR_DOMAIN in /etc/nginx/sites-available/ai-club.conf"
echo "    sudo certbot certonly --webroot -w /var/www/certbot -d YOUR_DOMAIN"
echo "    sudo systemctl restart nginx"
echo " 5. Deploy application code:"
echo "    sudo -u ${APP_USER} deploy/scripts/deploy.sh main"
echo "======================================================================"
