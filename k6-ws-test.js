import ws from 'k6/ws';
import { check } from 'k6';

export const options = {
  vus: 50,         // start safe with 50 concurrent fans (can try 100-200 locally)
  duration: '20s',
};

export default function () {
 const url = 'ws://localhost:5000/ws?matchId=demo&since=0';

  const res = ws.connect(url, {}, function (socket) {
    socket.on('open', () => {
      // keep connection open to receive live ball broadcasts
    });

    socket.on('message', (data) => {
      const msg = JSON.parse(data);
      check(msg, {
        'has message type': (m) => m && typeof m.type === 'string',
      });
    });

    socket.on('error', (e) => {
      if (e.error() !== 'websocket: close sent') {
        console.error('WS error:', e.error());
      }
    });

    socket.setTimeout(() => {
      socket.close();
    }, 15000);
  });

  check(res, { 'status is 101': (r) => r && r.status === 101 });
}