# DEPLOYMENT GUIDE - X-NET EMS Enterprise

## 1. Ubuntu Deployment

### Dependencies
```bash
sudo apt update
sudo apt install nodejs npm git
```

### Clone & Install
```bash
git clone <repository_url> xnet-ems
cd xnet-ems
npm ci --production
npm run build
```

## 2. PM2 启动
For persistent 24/7 background operation:
```bash
sudo npm install -g pm2
pm2 start server/server.js --name xnet-ems
pm2 save
pm2 startup
```

## 3. Nginx Reverse Proxy & HTTPS
We highly recommend exposing X-NET EMS via Nginx with HTTPS enabled, as WebSockets perform better over WSS.

```nginx
server {
    listen 443 ssl http2;
    server_name ems.example.com;

    ssl_certificate /path/to/cert.pem;
    ssl_certificate_key /path/to/key.pem;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
    }
}
```

## 4. SQLite Backup & Snapshot Restore
- **Automatic Backups**: The system auto-backs up `kuma.db` before major CSV imports to `data/asset_backups/`.
- **Manual Backups**: Simply run `cp data/kuma.db data/kuma_backup.db`.
- **Restore**: Overwrite `data/kuma.db` with a verified snapshot while the app is stopped.

## 5. Environment Variables & Production Profile
The system defaults to `production-heavy`. You can configure variables via PM2 or `.env` file:
```env
# Optional overriding
PORT=3001
DATA_DIR=./data/
```
In `src/realtime-state/SystemConfigManager.js`, change the default profile if deploying to a lightweight server (`small-office`).
