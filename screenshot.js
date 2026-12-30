const WebSocket = require('/Applications/OpenCLIApp.app/Contents/Resources/node_modules/ws');

(async () => {
    const tabs = await fetch('http://127.0.0.1:9223/json/list').then(r => r.json());
    const target = tabs.find(t => t.type === 'page' && t.url.includes('xiaohongshu'));
    if (!target) { console.log('NO XHS TAB'); process.exit(1); }
    console.log('TARGET:', target.url);

    // 不传 Origin，让 WS 自己处理
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    let id = 0;
    const send = (method, params={}) => new Promise(resolve => {
        const myId = ++id;
        ws.send(JSON.stringify({id: myId, method, params}));
        const onMsg = (m) => {
            const r = JSON.parse(m);
            if (r.id === myId) { ws.off('message', onMsg); resolve(r); }
        };
        ws.on('message', onMsg);
    });

    ws.on('open', async () => {
        console.log('WS OPENED');
        const shot = await send('Page.captureScreenshot', {format: 'png', captureBeyondViewport: false});
        if (shot.result?.data) {
            require('fs').writeFileSync('xhs-page.png', Buffer.from(shot.result.data, 'base64'));
            console.log('SCREENSHOT SAVED: xhs-page.png');
        } else {
            console.log('SHOT FAIL:', JSON.stringify(shot).slice(0, 300));
        }
        const eval1 = await send('Runtime.evaluate', {
            expression: `
                JSON.stringify({
                    title: document.title,
                    url: location.href,
                    bodyHead: document.body.innerText.slice(0, 600),
                    visibleLoginUI: Array.from(document.querySelectorAll('[class*="login"], [class*="qrcode"]')).map(e => e.className).slice(0, 8)
                })
            `,
            returnByValue: true
        });
        console.log('PAGE:', eval1.result?.result?.value);
        const cookies = await send('Network.getCookies', {urls:['https://www.xiaohongshu.com']});
        console.log('COOKIES COUNT:', cookies.result?.cookies?.length);
        (cookies.result?.cookies || []).slice(0, 15).forEach(c => {
            console.log(`  ${c.name}=${c.value.slice(0,16)}...  domain=${c.domain}  expires=${c.expires===-1?'session':new Date(c.expires*1000).toISOString().slice(0,10)}`);
        });
        ws.close();
    });
    ws.on('error', e => console.log('WS ERROR:', e.message));
    ws.on('unexpected-response', (req, res) => console.log('UNEXPECTED:', res.statusCode, res.statusMessage));
})();
