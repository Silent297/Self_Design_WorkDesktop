const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createExternalTime } = require('./time/external.cjs');

function startBridge(directory, getTime, confirm, now) {
  const file = path.join(directory, 'mcp-session.json');
  const token = randomUUID();
  let closed = false;
  const call = createExternalTime(getTime, async (items,options) => {
    const accepted = await confirm(items,options);
    return accepted && !closed;
  }, now);
  const server = http.createServer(async (req, res) => {
    if (closed || req.method !== 'POST' || req.url !== '/' || req.headers.origin ||
        req.headers.authorization !== 'Bearer ' + token) {
      res.writeHead(403).end();
      return;
    }
    try {
      let body = '';
      for await (const chunk of req.setEncoding('utf8')) {
        body += chunk;
        if (body.length > 65536) throw Error('请求太长');
      }
      const { name, input } = JSON.parse(body);
      if (closed) throw Error();
      const result = await call(name, input, () => !closed && !res.destroyed);
      res.end(JSON.stringify({ result }));
    } catch (error) {
      res.end(JSON.stringify({ error: error.code === 'VALIDATION_ERROR' ? error.message : '操作失败，请检查学期并刷新方案' }));
    }
  });
  server.on('error', () => console.error('MCP 本地连接启动失败'));
  server.listen(0, '127.0.0.1', () => {
    if (closed) return;
    try {
      fs.writeFileSync(file, JSON.stringify({ port: server.address().port, token }), { mode: 0o600 });
    } catch {
      server.close();
      console.error('无法保存 MCP 连接信息');
    }
  });
  return { server, close() {
    closed = true;
    server.close();
    server.closeAllConnections();
    try {
      if (JSON.parse(fs.readFileSync(file, 'utf8')).token === token) fs.unlinkSync(file);
    } catch { /* Missing or replaced session file. */ }
  } };
}

module.exports = { startBridge };
