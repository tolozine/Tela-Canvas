const clients = new Set();

export function handleEventsSse(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.write(': connected\n\n');
  clients.add(res);

  const timer = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clients.delete(res);
      clearInterval(timer);
    }
  }, 20000);

  req.on('close', () => {
    clearInterval(timer);
    clients.delete(res);
  });
}

export function broadcastEvent(event, payload) {
  const chunk = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of clients) {
    try {
      res.write(chunk);
    } catch {
      clients.delete(res);
    }
  }
}
