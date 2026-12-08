const { appendFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { pathToFileURL } = require('node:url');

let input = Buffer.alloc(0);
const ignoreShutdown = process.argv[3] === 'ignore-shutdown';
if (ignoreShutdown) {
  process.on('SIGTERM', () => {});
  setInterval(() => {}, 1000);
}
const targetUri = pathToFileURL(resolve('api.ts')).href;
const position = (line) => ({ line, character: 16 });
const range = (line) => ({ start: position(line), end: { ...position(line), character: 23 } });

function respond(request) {
  let result;
  switch (request.method) {
    case 'initialize':
      result = { capabilities: { definitionProvider: true } };
      break;
    case 'textDocument/definition': {
      const { line, character } = request.params.position;
      appendFileSync(process.argv[2], `${line}:${character}\n`);
      if (line === 2 && character === 43) {
        result = [{ targetUri, targetRange: range(0), targetSelectionRange: range(0) }];
      } else if (line === 3 && character === 45) {
        result = [0, 1].map((row) => ({ uri: targetUri, range: range(row) }));
      } else {
        result = null;
      }
      break;
    }
    case 'shutdown':
      if (ignoreShutdown) return;
      result = null;
      break;
    case 'exit':
      process.exit(0);
    default:
      return;
  }
  const body = JSON.stringify({ jsonrpc: '2.0', id: request.id, result });
  process.stdout.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n`);
  process.stdout.write(body);
}

process.stdin.on('data', (chunk) => {
  input = Buffer.concat([input, chunk]);
  while (input.length) {
    const header = input.indexOf('\r\n\r\n');
    if (header < 0) return;
    const length = Number(input.toString('ascii', 0, header).split(':')[1]);
    const end = header + 4 + length;
    if (end > input.length) return;
    respond(JSON.parse(input.toString('utf8', header + 4, end)));
    input = input.subarray(end);
  }
});
