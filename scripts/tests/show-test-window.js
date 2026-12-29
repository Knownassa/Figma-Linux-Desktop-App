// Only for an isolated Actions runner with a fresh, unauthenticated profile.
// A raw X11 map does not cause Electron to paint an invisible BrowserWindow.
async function showWindow() {
  const targets = await (await fetch('http://127.0.0.1:9231/json/list')).json();
  const socket = new WebSocket(targets[0].webSocketDebuggerUrl);
  const timeout = setTimeout(() => process.exit(1), 10000);
  socket.onopen = () => socket.send(JSON.stringify({
    id: 1,
    method: 'Runtime.evaluate',
    params: {
      expression: `(() => {
        const electron = process.getBuiltinModule('module').createRequire(process.cwd() + '/probe.js')('electron');
        const win = electron.BrowserWindow.getAllWindows().find(w => w.__figmaCustomChrome);
        if (!win) throw new Error('No custom chrome window');
        const visible = win.isVisible();
        win.show();
        return {visibleBefore: visible, visibleAfter: win.isVisible()};
      })()`,
      returnByValue: true,
    },
  }));
  socket.onmessage = ({data}) => {
    const response = JSON.parse(data);
    if (response.id !== 1) return;
    console.log(JSON.stringify(response));
    clearTimeout(timeout);
    socket.close();
    if (!response.result?.result?.value?.visibleAfter) process.exitCode = 1;
  };
}
showWindow().catch(error => { console.error(error); process.exitCode = 1; });
