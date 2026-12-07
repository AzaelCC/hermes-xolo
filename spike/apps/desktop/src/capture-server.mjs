// Records the headers of one WebSocket upgrade, then refuses it. Spike #22 item 3 (Origin check).
import { createServer } from 'node:http'
import { writeFileSync } from 'node:fs'
const out = process.argv[2]
const server = createServer()
server.on('upgrade', (req, socket) => {
  writeFileSync(out, JSON.stringify(req.headers, null, 2))
  socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
  server.close()
})
server.listen(47123, '127.0.0.1', () => console.log('capture listening on 47123'))
