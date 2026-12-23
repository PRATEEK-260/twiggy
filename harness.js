// Feed requests through Node's HTTP parser without binding a network socket.
import {once} from 'node:events';
import http from 'node:http';
import {Duplex} from 'node:stream';

process.env.IN_PROCESS = '1';
process.env.DB = ':memory:';
process.env.WEATHER ??= '0';
const {app} = await import('./server.js');
const server = http.createServer(app);
// Model providers are real hosts; only localhost goes to the in-memory server.
const network = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init), url = new URL(request.url);
  if (!['localhost', '127.0.0.1'].includes(url.hostname)) return network(input, init);
  const body = Buffer.from(await request.arrayBuffer());
  const chunks = [];
  const socket = new Duplex({
    read() {},
    write(chunk, enc, cb) {
      chunks.push(Buffer.from(chunk));
      cb();
    }
  });
  Object.defineProperty(socket, 'localPort', {value: 3000});
  request.headers.set('host', url.host);
  request.headers.set('connection', 'close');
  request.headers.set('content-length', String(body.length));
  const done = once(socket, 'finish');
  server.emit('connection', socket);
  socket.push(Buffer.concat([
    Buffer.from([
      request.method + ' ' + url.pathname + url.search + ' HTTP/1.1',
      ...Array.from(request.headers, ([k, v]) => k + ': ' + v), '', ''
    ].join('\r\n')),
    body
  ]));
  await done;
  socket.destroy();
  const raw = Buffer.concat(chunks), i = raw.indexOf('\r\n\r\n');
  const [status, ...headers] = raw.subarray(0, i).toString().split('\r\n');
  const h =
      new Headers(headers.map(s => [s.slice(0, s.indexOf(':')), s.slice(s.indexOf(':') + 1)]));
  let data = raw.subarray(i + 4);
  if (h.get('transfer-encoding') === 'chunked') {
    const parts = [];
    while (data.length) {
      const j = data.indexOf('\r\n'), size = parseInt(data.subarray(0, j).toString(), 16);
      if (!size) break;
      parts.push(data.subarray(j + 2, j + 2 + size));
      data = data.subarray(j + 4 + size);
    }
    data = Buffer.concat(parts);
  }
  return new Response(data, {status: Number(status.split(' ')[1]), headers: h});
};
