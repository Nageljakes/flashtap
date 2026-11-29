const { app, BrowserWindow, Menu, dialog, shell } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const net = require('node:net');

let child, window, quitting = false;
const root = path.join(__dirname, '..');
const iconPath = path.join(root, process.platform === 'win32' ? 'build/icon.ico' : 'build/icon.png');

app.commandLine.appendSwitch('ignore-gpu-blocklist');

function stopServer() {
  quitting = true;
  if (child && !child.killed) {
    try { child.kill(); } catch {}
  }
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    stopServer();
    app.quit();
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (window) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });
  app.whenReady().then(start).catch(error => {
    dialog.showErrorBox('Flash Games', error.message);
    app.quit();
  });
}

async function free(port) {
  return new Promise(resolve => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.listen({ port, exclusive: true }, () => probe.close(() => resolve(true)));
  });
}

async function start() {
  if (process.platform === 'win32') app.setAppUserModelId('com.jaxtech.flashgames');
  const userData = app.getPath('userData');
  fs.mkdirSync(userData, { recursive: true });
  const config = path.join(userData, 'game-config.json');
  if (!fs.existsSync(config)) {
    const previous = path.join(root, 'data/initial-game-config.json');
    if (fs.existsSync(previous)) fs.copyFileSync(previous, config);
  }
  let port = 3000;
  while (!(await free(port))) {
    port++;
    if (port > 3020) throw new Error('Ports 3000–3020 are in use. Close other game servers and try again.');
  }
  const base = `http://localhost:${port}`;
  const outFd = fs.openSync(path.join(userData, 'server.log'), 'a');
  const errFd = fs.openSync(path.join(userData, 'server-error.log'), 'a');
  try {
    child = spawn(process.execPath, [path.join(root, 'server.js'), '--port', String(port), '--config', config, '--quiet'], {
      cwd: root,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      windowsHide: true,
      stdio: ['ignore', outFd, errFd]
    });
  } finally {
    fs.closeSync(outFd);
    fs.closeSync(errFd);
  }
  child.on('exit', (code, signal) => {
    if (!quitting) {
      dialog.showErrorBox('Flash Games', `The game server stopped (${code ?? signal ?? 'unknown'}). Restart Flash Games to reconnect.`);
      app.quit();
    }
  });
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base + '/api/health')).ok) { ready = true; break; } } catch {}
    await new Promise(r => setTimeout(r, 150));
  }
  if (!ready) throw new Error('The game server could not start. See server-error.log in ' + userData);
  window = new BrowserWindow({
    width: 1440,
    height: 1000,
    minWidth: 1000,
    minHeight: 700,
    title: 'Flash Games',
    backgroundColor: '#100e1c',
    autoHideMenuBar: true,
    icon: iconPath,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  Menu.setApplicationMenu(null);
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(base + '/')) {
      const display = new BrowserWindow({
        width: 1440,
        height: 900,
        title: 'Flash Games · Spectator',
        backgroundColor: '#100e1c',
        autoHideMenuBar: true,
        icon: iconPath,
        webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
      });
      display.loadURL(url);
      return { action: 'deny' };
    }
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(base + '/')) {
      event.preventDefault();
      if (/^https?:/.test(url)) shell.openExternal(url);
    }
  });
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') {
      window.setFullScreen(!window.isFullScreen());
      event.preventDefault();
    }
  });
  window.loadURL(base + '/platform');
  window.maximize();
  window.on('closed', () => { window = null; app.quit(); });
}

app.on('before-quit', stopServer);
app.on('window-all-closed', () => app.quit());
