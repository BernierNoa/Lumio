import { createServer, type AddressInfo, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';

export interface Tunnel {
  /** Port local (127.0.0.1) qui mène au cœur distant. */
  port: number;
  close(): Promise<void>;
}

/** Redirection locale : chaque connexion à 127.0.0.1:<port> devient un canal SSH vers 127.0.0.1:`remotePort`. */
export async function openTunnel(
  forward: (port: number) => Promise<Duplex>,
  remotePort: number,
): Promise<Tunnel> {
  const sockets = new Set<Socket>();
  const server = createServer((sock) => {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
    sock.on('error', () => sock.destroy());
    sock.pause();
    forward(remotePort).then(
      (stream) => {
        stream.on('error', () => sock.destroy());
        stream.on('close', () => sock.destroy());
        sock.on('close', () => stream.destroy());
        sock.pipe(stream).pipe(sock);
        sock.resume();
      },
      () => sock.destroy(),
    );
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
      }),
  };
}
