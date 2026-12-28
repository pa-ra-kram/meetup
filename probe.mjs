import http from 'node:http';
import fs from 'node:fs';
import { join } from 'node:path';

export function probeState(home, port) {
  const { origin, owner, key } = JSON.parse(fs.readFileSync(join(home, '.lan.json'), 'utf8'));
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        method: 'POST',
        path: '/api/state',
        signal: AbortSignal.timeout(10000),
        headers: {
          host: new URL(origin).host,
          origin,
          'x-meetup-user': owner,
          'x-meetup-key': key,
          'x-forwarded-proto': 'https',
          'x-meetup': '1',
          'x-meetup-profile': 'default',
          'content-type': 'application/json',
        },
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (body += chunk));
        res.on('error', reject);
        res.on('end', () => {
          try {
            const state = JSON.parse(body);
            if (
              res.statusCode !== 200 ||
              !state.settings ||
              !Array.isArray(state.rooms) ||
              !state.rooms.length
            )
              throw Error('Workspace state unavailable');
            resolve();
          } catch {
            reject(Error('Workspace check failed'));
          }
        });
      },
    );
    req.on('error', reject);
    req.end('{}');
  });
}
