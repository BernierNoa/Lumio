import {
  createCipheriv,
  createDecipheriv,
  createECDH,
  createPrivateKey,
  createPublicKey,
  hkdfSync,
  randomBytes,
  sign,
  verify,
} from 'node:crypto';

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export const PUSH_TTL_SECONDS = 24 * 3600;
const RECORD_SIZE = 4096;
const KEY_ID_LEN = 65;

const b64url = (b: Buffer): string => b.toString('base64url');

export function generateVapidKeys(subject = 'mailto:lumio@localhost'): VapidKeys {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    publicKey: b64url(ecdh.getPublicKey()),
    privateKey: b64url(ecdh.getPrivateKey()),
    subject,
  };
}

function privateKeyOf(base64url: string) {
  const d = Buffer.from(base64url, 'base64url');
  if (d.length !== 32) throw new Error('Clé privée VAPID invalide');
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(d);
  const pub = ecdh.getPublicKey();
  return createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: b64url(d),
      x: b64url(pub.subarray(1, 33)),
      y: b64url(pub.subarray(33, 65)),
    },
    format: 'jwk',
  });
}

function publicKeyOf(base64url: string) {
  const raw = Buffer.from(base64url, 'base64url');
  if (raw.length !== KEY_ID_LEN || raw[0] !== 0x04) throw new Error('Clé publique VAPID invalide');
  return createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: b64url(raw.subarray(1, 33)),
      y: b64url(raw.subarray(33, 65)),
    },
    format: 'jwk',
  });
}

export function vapidPublicKeyFromPrivate(privateKeyBase64url: string): string {
  const d = Buffer.from(privateKeyBase64url, 'base64url');
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(d);
  return b64url(ecdh.getPublicKey());
}

export function vapidAuthorization(
  endpoint: string,
  keys: VapidKeys,
  now: number,
): string {
  const aud = new URL(endpoint).origin;
  const header = b64url(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payload = b64url(
    Buffer.from(
      JSON.stringify({
        aud,
        exp: Math.floor(now / 1000) + 12 * 3600,
        sub: keys.subject,
      }),
    ),
  );
  const signingInput = `${header}.${payload}`;
  const signature = sign('sha256', Buffer.from(signingInput), {
    key: privateKeyOf(keys.privateKey),
    dsaEncoding: 'ieee-p1363',
  });
  return `vapid t=${signingInput}.${b64url(signature)}, k=${keys.publicKey}`;
}

export function verifyVapidJwt(token: string, publicKeyBase64url: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    return verify(
      'sha256',
      Buffer.from(`${parts[0]}.${parts[1]}`),
      { key: publicKeyOf(publicKeyBase64url), dsaEncoding: 'ieee-p1363' },
      Buffer.from(parts[2]!, 'base64url'),
    );
  } catch {
    return false;
  }
}

const hkdf = (ikm: Buffer, salt: Buffer, info: Buffer, length: number): Buffer =>
  Buffer.from(hkdfSync('sha256', ikm, salt, info, length));

export function encryptPayload(
  target: Pick<PushTarget, 'p256dh' | 'auth'>,
  payload: Buffer,
): { body: Buffer; salt: Buffer; localPublic: Buffer } {
  const uaPublic = Buffer.from(target.p256dh, 'base64url');
  if (uaPublic.length !== KEY_ID_LEN || uaPublic[0] !== 0x04)
    throw new Error('Clé publique du navigateur invalide');
  const auth = Buffer.from(target.auth, 'base64url');
  if (auth.length !== 16) throw new Error("Secret d'authentification du navigateur invalide");
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const localPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const ikm = hkdf(
    shared,
    auth,
    Buffer.concat([
      Buffer.from('WebPush: info\0', 'utf8'),
      uaPublic,
      localPublic,
    ]),
    32,
  );
  const salt = randomBytes(16);
  const cek = hkdf(ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16);
  const nonce = hkdf(ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12);
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const padded = Buffer.concat([payload, Buffer.from([0x02])]);
  const ciphertext = Buffer.concat([cipher.update(padded), cipher.final(), cipher.getAuthTag()]);
  const head = Buffer.alloc(21);
  salt.copy(head, 0);
  head.writeUInt32BE(RECORD_SIZE, 16);
  head.writeUInt8(KEY_ID_LEN, 20);
  return { body: Buffer.concat([head, localPublic, ciphertext]), salt, localPublic };
}

export function decryptPayload(
  body: Buffer,
  uaPrivateKey: Buffer,
  auth: Buffer,
): Buffer {
  const salt = body.subarray(0, 16);
  const idLen = body.readUInt8(20);
  if (idLen !== KEY_ID_LEN) throw new Error('En-tête aes128gcm invalide');
  const asPublic = body.subarray(21, 21 + idLen);
  const ciphertext = body.subarray(21 + idLen);
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(uaPrivateKey);
  const uaPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(asPublic);
  const ikm = hkdf(
    shared,
    auth,
    Buffer.concat([Buffer.from('WebPush: info\0', 'utf8'), uaPublic, asPublic]),
    32,
  );
  const cek = hkdf(ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16);
  const nonce = hkdf(ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12);
  const tag = ciphertext.subarray(ciphertext.length - 16);
  const decipher = createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ciphertext.subarray(0, -16)), decipher.final()]);
  const end = plain.lastIndexOf(0x02);
  if (end < 0) throw new Error('Remplissage aes128gcm introuvable');
  return plain.subarray(0, end);
}
