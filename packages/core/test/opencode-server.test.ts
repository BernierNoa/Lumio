import type { AgentEventDraft } from '@lumio/protocol';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OpenCodeAdapter, openCodeMcpConfig, openCodeSkillRules } from '../src/adapters/opencode';
import { OpenCodeEventMapper } from '../src/adapters/opencode-mapper';
import { OpenCodeServerPool } from '../src/adapters/opencode-server';
import { waitFor } from './helpers';

/**
 * Faux `opencode` : `serve` imite l'API HTTP + SSE observée sur OpenCode 1.19.6, `run` rejoue une réponse minimale.
 * Le texte du message choisit le scénario. Chaque appel est journalisé dans `log`.
 */
const script = (log: string, serve: boolean) => `#!/usr/bin/env node
const fs=require('fs'),http=require('http');
const log=(o)=>fs.appendFileSync(${JSON.stringify(log)},JSON.stringify(o)+'\\n');
const argv=process.argv.slice(2);
log({spawn:argv[0],argv,noSkills:process.env.OPENCODE_DISABLE_EXTERNAL_SKILLS,pid:process.pid});
if(argv[0]!=='serve'){
  for(const e of [{type:'text',sessionID:'ses_run',part:{id:'p',text:'par run'}},{type:'step_finish',sessionID:'ses_run',part:{reason:'stop',tokens:{input:1,output:1}}}]) console.log(JSON.stringify(e));
  process.exit(0);
}
if(!${serve}) process.exit(1);
const auth='Basic '+Buffer.from(process.env.OPENCODE_SERVER_USERNAME+':'+process.env.OPENCODE_SERVER_PASSWORD).toString('base64');
let sse; const emit=(type,properties)=>sse.write('data: '+JSON.stringify({payload:{type,properties}})+'\\n\\n');
const part=(p)=>emit('message.part.updated',{sessionID:'ses_1',part:p});
const idle=()=>{emit('session.status',{sessionID:'ses_1',status:{type:'idle'}});emit('session.idle',{sessionID:'ses_1'});};
const finish=()=>{part({id:'f',type:'step-finish',reason:'stop',tokens:{input:5,output:2}});idle();};
http.createServer((req,res)=>{
  if(req.headers.authorization!==auth){res.writeHead(401).end();return;}
  const path=req.url.split('?')[0]; let body='';
  if(path==='/global/event'){sse=res;res.writeHead(200,{'content-type':'text/event-stream'});res.write('data: {"payload":{"type":"server.connected","properties":{}}}\\n\\n');return;}
  req.on('data',(c)=>body+=c).on('end',()=>{
    const j=body?JSON.parse(body):{}; log({path,body:j});
    if(path==='/session'){res.end('{"id":"ses_1"}');return;}
    if(path.startsWith('/permission/')){res.end('true');finish();return;}
    if(path.endsWith('/abort')){res.end('true');idle();return;}
    if(!path.endsWith('/prompt_async')){res.end('{}');return;}
    res.writeHead(204).end();
    const text=j.parts.at(-1).text;
    // Reliquat d'un tour précédent : doit être ignoré.
    emit('session.idle',{sessionID:'ses_1'});
    emit('session.status',{sessionID:'ses_1',status:{type:'busy'}});
    if(text.includes('MEURS')) process.exit(3);
    if(text.includes('LONG')) return;
    if(text.includes('QUOTA')){emit('session.status',{sessionID:'ses_1',status:{type:'retry',attempt:1,message:'Go usage limit reached',next:Date.now()+3600e3}});return;}
    if(text.includes('PERM')){emit('permission.asked',{id:'per_1',sessionID:'ses_enfant'});return;}
    part({id:'t1',type:'tool',tool:'bash',callID:'c1',state:{status:'running',input:{command:'ls'}}});
    part({id:'t1',type:'tool',tool:'bash',callID:'c1',state:{status:'completed',input:{command:'ls'},output:'a'}});
    part({id:'x',type:'text',text:''});
    for(const d of ['Bon','jour']) emit('message.part.delta',{sessionID:'ses_1',partID:'x',field:'text',delta:d});
    part({id:'x',type:'text',text:'Bonjour',time:{start:1,end:2}});
    finish();
  });
}).listen(0,'127.0.0.1',function(){console.log('opencode server listening on http://127.0.0.1:'+this.address().port);});
`;

// Le faux binaire est un script `#!` : non exécutable sous Windows.
describe.skipIf(process.platform === 'win32')('OpenCode : serveur gardé chaud', () => {
  let dir: string;
  let log: string;
  let pool: OpenCodeServerPool;
  let events: AgentEventDraft[];
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'lumio-oc-server-'));
    log = join(dir, 'log.jsonl');
    pool = new OpenCodeServerPool();
    events = [];
  });
  afterEach(() => {
    pool.dispose();
    rmSync(dir, { recursive: true, force: true });
  });

  interface Call {
    spawn?: string;
    noSkills?: string;
    pid?: number;
    path?: string;
    body?: { reply?: string };
  }
  const calls = (): Call[] =>
    existsSync(log)
      ? readFileSync(log, 'utf8')
          .trim()
          .split('\n')
          .map((l) => JSON.parse(l) as Call)
      : [];
  const open = (opts: { serve?: boolean; mode?: 'auto' | 'default'; noSkills?: boolean } = {}) => {
    const bin = join(dir, 'fake-opencode');
    writeFileSync(bin, script(log, opts.serve ?? true));
    chmodSync(bin, 0o755);
    return new OpenCodeAdapter({ binary: () => bin, pool }).start(
      {
        cwd: dir,
        model: 'opencode-go/kimi-k3',
        permissionMode: opts.mode ?? 'auto',
        ...(opts.noSkills ? { noSkills: true } : {}),
      },
      {
        emit: (d) => events.push(d),
        setEngineSessionId: () => undefined,
        crash: (e) => {
          throw e;
        },
      },
    );
  };
  const turns = (n: number) =>
    waitFor(() => events.filter((e) => e.type === 'turn.completed').length === n);

  it('réutilise le même serveur, diffuse le texte au fil de l’eau et l’outil dès son lancement', async () => {
    const s = open({ noSkills: true });
    s.send('Salut');
    await turns(1);
    expect(events.map((e) => e.type)).toEqual([
      'tool.call',
      'tool.result',
      'message.delta',
      'message.delta',
      'message.completed',
      'turn.completed',
    ]);
    expect(events.at(-1)).toMatchObject({ reason: 'completed', usage: { inputTokens: 5 } });
    s.send('Encore');
    await turns(2);
    const seen = calls();
    expect(seen.filter((c) => c.spawn)).toHaveLength(1);
    expect(seen[0]).toMatchObject({ spawn: 'serve', noSkills: '1' });
    // Titre fixe : pas d'appel de modèle pour nommer la session.
    expect(seen.filter((c) => c.path === '/session')).toMatchObject([{ body: { title: 'Lumio' } }]);
    expect(seen.find((c) => c.path === '/session/ses_1/prompt_async')?.body).toMatchObject({
      model: { providerID: 'opencode-go', modelID: 'kimi-k3' },
    });
    await s.close();
  });

  it('répond aux demandes de permission des sous-agents selon le mode', async () => {
    const auto = open();
    auto.send('PERM');
    await turns(1);
    const strict = open({ mode: 'default' });
    strict.send('PERM');
    await turns(2);
    expect(
      calls()
        .filter((c) => String(c.path).startsWith('/permission/'))
        .map((c) => c.body?.reply),
    ).toEqual(['once', 'reject']);
  });

  it('interrompt le tour puis accepte le message suivant sur le même serveur', async () => {
    const s = open();
    s.send('LONG');
    await waitFor(() => calls().some((c) => String(c.path).endsWith('/prompt_async')));
    await s.interrupt();
    await turns(1);
    expect(events.at(-1)).toMatchObject({ type: 'turn.completed', reason: 'interrupted' });
    s.send('Encore');
    await turns(2);
    expect(events.at(-1)).toMatchObject({ reason: 'completed' });
    expect(calls().filter((c) => c.spawn)).toHaveLength(1);
  });

  it('quota Go épuisé : signalé tout de suite au lieu d’attendre l’heure de réessai', async () => {
    open().send('QUOTA');
    await turns(1);
    expect(events[0]).toMatchObject({ type: 'error', code: 'rate_limit' });
    expect(events[1]).toMatchObject({ type: 'turn.completed', reason: 'error' });
  });

  it('serveur arrêté en plein tour : erreur, puis nouveau serveur au tour suivant', async () => {
    const s = open();
    s.send('MEURS');
    await turns(1);
    expect(events.at(-1)).toMatchObject({ reason: 'error' });
    s.send('Salut');
    await turns(2);
    expect(events.at(-1)).toMatchObject({ reason: 'completed' });
  });

  it('`serve` indisponible : repli sur `opencode run`, sans réessayer à chaque tour', async () => {
    const s = open({ serve: false });
    s.send('Salut');
    await turns(1);
    expect(events.find((e) => e.type === 'message.completed')).toMatchObject({ text: 'par run' });
    s.send('Encore');
    await turns(2);
    expect(calls().map((c) => c.spawn)).toEqual(['serve', 'run', 'run']);
  });

  it('fermer la session en plein tour arrête le serveur', async () => {
    const s = open();
    s.send('LONG');
    await waitFor(() => calls().some((c) => String(c.path).endsWith('/prompt_async')));
    const pid = calls()[0]!.pid!;
    await s.close();
    await waitFor(() => {
      try {
        process.kill(pid, 0);
        return false;
      } catch {
        return true;
      }
    });
  });
});

describe('OpenCode : skills et secrets', () => {
  it('applique le filtre de skills de Lumio', () => {
    expect(openCodeSkillRules(['lumio:impeccable', 'graphify'])).toEqual({
      '*': 'deny',
      impeccable: 'allow',
      graphify: 'allow',
    });
    expect(JSON.parse(openCodeMcpConfig({}, true, []))).toMatchObject({
      permission: { bash: 'deny', skill: { '*': 'deny' } },
    });
    expect(JSON.parse(openCodeMcpConfig({}, false))).not.toHaveProperty('permission');
  });

  it('masque un secret coupé entre deux fragments', () => {
    const m = new OpenCodeEventMapper(['SECRET-42']);
    const out = ['clé SEC', 'RET-42 fin du texte'].flatMap((text) =>
      m.map({ type: 'text_delta', part: { id: 'a', text } }),
    );
    out.push(...m.map({ type: 'text', part: { id: 'a', text: 'clé SECRET-42 fin du texte' } }));
    const streamed = out.flatMap((e) => (e.type === 'message.delta' ? [e.text] : [])).join('');
    expect(streamed).toBe('clé •••• fin du texte');
  });
});
