#!/usr/bin/env python3
"""Install on the existing Ubuntu VPS; no database destruction, no relay changes."""
import argparse
import datetime
import json
import os
import pwd
import re
import secrets
import shutil
import subprocess
import sys
import urllib.parse
import urllib.request
from pathlib import Path


def run(*args):
    subprocess.run(args, check=True)


def atomic(path, content, mode=0o644):
    path = Path(path)
    tmp = path.with_name(path.name + '.new')
    tmp.write_text(content)
    tmp.chmod(mode)
    os.replace(tmp, path)


def add_nginx_location(text):
    include = 'include /etc/nginx/snippets/ib-storage-location.conf;'
    if include in text:
        return text
    matches = list(re.finditer(r'(?m)^[ \t]*location\s+(?:(?:\^~|=)\s+)?/chat/\s*\{', text))
    if len(matches) != 1:
        raise ValueError('不能唯一识别现有 /chat/ 配置，尚未修改。请提供不含密钥的 nginx server 配置。')
    pos = matches[0].start()
    return text[:pos] + '    ' + include + '\n' + text[pos:]


def main():
    if os.geteuid() != 0:
        raise SystemExit('请在 VPS 的 root 终端运行安装程序')
    p = argparse.ArgumentParser()
    p.add_argument('--origin')
    p.add_argument('--nginx-site', default='/etc/nginx/conf.d/tidal-echo.conf')
    p.add_argument('--web-root', default='/var/www/ib')
    args = p.parse_args()
    here = Path(__file__).resolve().parent
    cfgdir = Path('/etc/ib-storage')
    config = cfgdir / 'origin.json'
    previous = json.loads(config.read_text())['origin'] if config.exists() else None
    origin = args.origin or previous or input('粘贴你目前打开 IB 的 HTTPS 网址（可以带 /ib/ 路径）：').strip()
    u = urllib.parse.urlsplit(origin)
    if u.scheme != 'https' or not u.hostname or u.username or u.password or re.search(r'[\s\x00-\x1f]', u.netloc):
        raise SystemExit('需要有效的 HTTPS 网址，不包含用户名或密码')
    origin = 'https://' + u.netloc
    if not re.fullmatch(r'https://[A-Za-z0-9.\-]+(?::[0-9]{1,5})?', origin):
        raise SystemExit('请使用正常域名形式的 HTTPS 地址')
    site, web = Path(args.nginx_site), Path(args.web_root)
    if not (web / 'index.html').is_file() or not site.is_file():
        raise SystemExit('没有找到当前 IB 页面或 nginx 配置，请核对路径')
    if not shutil.which('nginx') or not shutil.which('systemctl'):
        raise SystemExit('需要现有 nginx 与 systemd')
    old_site = site.read_text()
    new_site = add_nginx_location(old_site)
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%d-%H%M%S')
    backups = Path('/root/ib-trial')
    backups.mkdir(parents=True, exist_ok=True)
    shutil.copy2(site, backups / ('nginx-before-storage-' + stamp + '.conf'))
    shutil.copy2(web / 'index.html', backups / ('ib-before-storage-' + stamp + '.html'))
    try:
        account = pwd.getpwnam('ib-storage')
    except KeyError:
        run('useradd', '--system', '--home-dir', '/var/lib/ib-storage', '--shell', '/usr/sbin/nologin', 'ib-storage')
        account = pwd.getpwnam('ib-storage')
    for d in [cfgdir, Path('/var/lib/ib-storage')]:
        d.mkdir(parents=True, exist_ok=True, mode=0o700)
        os.chown(d, account.pw_uid, account.pw_gid)
        d.chmod(0o700)
    key = cfgdir / 'key'
    if not key.exists():
        atomic(key, secrets.token_urlsafe(48) + '\n', 0o600)
    os.chown(key, account.pw_uid, account.pw_gid)
    key.chmod(0o600)
    atomic(config, json.dumps({'origin': origin}), 0o600)
    os.chown(config, account.pw_uid, account.pw_gid)
    dest = Path('/opt/ib-storage')
    dest.mkdir(parents=True, exist_ok=True)
    dest.chmod(0o755)
    for name in ['server.py', 'backup.py']:
        shutil.copy2(here / name, dest / name)
        (dest / name).chmod(0o644)
    snippet = Path('/etc/nginx/snippets/ib-storage-location.conf')
    snippet.parent.mkdir(parents=True, exist_ok=True)
    atomic(snippet, '''location ^~ /ib-data/ {
    proxy_pass http://127.0.0.1:3012/;
    client_max_body_size 5m;
    client_body_timeout 100s;
    proxy_read_timeout 100s;
    proxy_send_timeout 100s;
    proxy_set_header Host $host;
    proxy_set_header Authorization $http_authorization;
    proxy_set_header Origin $http_origin;
    proxy_buffering off;
    add_header Cache-Control "no-store" always;
}
''')
    unit = '''[Unit]
Description=IB private server storage
After=network.target
[Service]
User=ib-storage
Group=ib-storage
ExecStart=/usr/bin/python3 /opt/ib-storage/server.py --origin ORIGIN
Restart=on-failure
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/ib-storage
[Install]
WantedBy=multi-user.target
'''.replace('ORIGIN', origin)
    atomic('/etc/systemd/system/ib-storage.service', unit)
    atomic('/etc/systemd/system/ib-storage-backup.service', '''[Unit]
Description=IB consistent local daily backup
[Service]
Type=oneshot
User=ib-storage
Group=ib-storage
ExecStart=/usr/bin/python3 /opt/ib-storage/backup.py
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/ib-storage
''')
    atomic('/etc/systemd/system/ib-storage-backup.timer', '''[Unit]
Description=IB daily local backup
[Timer]
OnCalendar=*-*-* 04:15:00 Asia/Shanghai
Persistent=true
RandomizedDelaySec=300
[Install]
WantedBy=timers.target
''')
    try:
        atomic(site, new_site)
        run('nginx', '-t')
        run('systemctl', 'daemon-reload')
        run('systemctl', 'enable', '--now', 'ib-storage.service')
        run('systemctl', 'restart', 'ib-storage.service')
        # Confirm authenticated health without exposing the credential in command arguments or logs.
        import time
        err = None
        for _ in range(20):
            try:
                req = urllib.request.Request('http://127.0.0.1:3012/head', headers={'Authorization': 'Bearer ' + key.read_text().strip(), 'Origin': origin})
                with urllib.request.urlopen(req, timeout=2) as r:
                    json.load(r)
                err = None
                break
            except Exception as e:
                err = e
                time.sleep(.25)
        if err:
            raise RuntimeError('存储服务尚未就绪，请检查 systemctl status ib-storage')
        run('systemctl', 'reload', 'nginx')
    except Exception:
        atomic(site, old_site)
        print('安装未完成，已还原 nginx 配置；IB 页面尚未改动。数据库及密钥保留。', file=sys.stderr)
        raise
    for src, target in [('sync.js', 'server-sync.js'), ('server-storage.html', 'server-storage.html')]:
        atomic(web / target, (here / src).read_text())
    html = (web / 'index.html').read_text()
    if 'id="ib-server-sync"' not in html:
        if '<head>' not in html:
            raise SystemExit('IB 页面缺少 head，尚未插入同步模块')
        html = html.replace('<head>', '<head>\n<script id="ib-server-sync" src="server-sync.js"></script>', 1)
        atomic(web / 'index.html', html)
    run('systemctl', 'enable', '--now', 'ib-storage-backup.timer')
    run('systemctl', 'start', 'ib-storage-backup.service')
    print('服务器存储已安装。聊天数据尚未迁移。')
    print('管理页面：' + origin + '/ib/server-storage.html')
    print('在私人的 VPS 终端运行 cat /etc/ib-storage/key，复制结果到管理页。不要发到聊天。')
    print('首次上传或恢复前请关闭其他 IB 页面。异地备份尚未配置。')


if __name__ == '__main__':
    main()
