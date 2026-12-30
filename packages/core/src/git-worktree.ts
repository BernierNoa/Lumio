import { ProtocolError } from '@lumio/protocol';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { simpleGit, type SimpleGit } from 'simple-git';
import { ProjectGit } from './git';

const UNSAFE_ENV = /^(PAGER|EDITOR|VISUAL|GIT_PAGER|GIT_EDITOR|SSH_ASKPASS|DISPLAY)$/i;

function worktreeGitEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined || k.startsWith('GIT_') || k.startsWith('LUMIO_') || UNSAFE_ENV.test(k)) {
      continue;
    }
    out[k] = v;
  }
  out['GIT_TERMINAL_PROMPT'] = '0';
  out['GIT_OPTIONAL_LOCKS'] = '0';
  out['LC_ALL'] = 'C';
  return out;
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Opérations Git isolées pour les worktrees d'agents, la fusion groupée sur la branche principale,
 * et les snapshots/rewind avant chaque tour d'agent.
 */
export class WorktreeGit {
  private readonly git: SimpleGit;
  private readonly pg: ProjectGit;

  constructor(private readonly root: string) {
    if (!existsSync(root)) {
      throw new ProtocolError('not_a_git_repo', `Dossier introuvable : ${root}`);
    }
    this.git = simpleGit({ baseDir: root, maxConcurrentProcesses: 4 }).env(worktreeGitEnv());
    this.pg = new ProjectGit(root);
  }

  private async rawOut(args: string[]): Promise<string> {
    return this.git.raw(args);
  }

  private async hasHead(): Promise<boolean> {
    try {
      const out = await this.git.raw(['rev-parse', '--verify', '-q', 'HEAD']);
      return /^[0-9a-f]{7,64}$/i.test(out.trim());
    } catch {
      return false;
    }
  }

  /** Branche cible par défaut pour les worktrees (`main`, sinon `master`, sinon la branche courante). */
  async defaultBaseBranch(): Promise<string> {
    const st = await this.pg.status();
    if (st.state !== 'repo') {
      throw new ProtocolError('not_a_git_repo', "Ce dossier n'est pas un dépôt Git");
    }
    if (!(await this.hasHead())) {
      throw new ProtocolError(
        'git_error',
        'Fais au moins un premier commit avant de créer un worktree.',
      );
    }
    const { branches } = await this.pg.branches();
    const locals = new Set(branches.filter((b) => !b.remote).map((b) => b.name));
    if (locals.has('main')) return 'main';
    if (locals.has('master')) return 'master';
    const current = branches.find((b) => !b.remote && b.current)?.name;
    if (current) return current;
    throw new ProtocolError(
      'git_error',
      'HEAD détaché : bascule sur une branche avant de créer un worktree.',
    );
  }

  /** Crée un worktree isolé et sa branche dédiée à partir de `baseBranch` (ou `defaultBaseBranch`). */
  async createWorktree(
    worktreePath: string,
    branchName: string,
    baseBranch?: string,
  ): Promise<{ worktreePath: string; branch: string; baseBranch: string }> {
    const base = baseBranch ?? (await this.defaultBaseBranch());
    mkdirSync(path.dirname(worktreePath), { recursive: true });
    await this.rawOut(['worktree', 'add', '-b', branchName, worktreePath, base]);
    return { worktreePath, branch: branchName, baseBranch: base };
  }

  /** Supprime un worktree et optionnellement sa branche locale. */
  async removeWorktree(
    worktreePath: string,
    branchName?: string | null,
    force = false,
  ): Promise<void> {
    try {
      await this.rawOut(['worktree', 'remove', ...(force ? ['--force'] : []), worktreePath]);
    } catch {
      if (existsSync(worktreePath)) {
        rmSync(worktreePath, { recursive: true, force: true });
      }
      await this.rawOut(['worktree', 'prune']).catch(() => undefined);
    }
    if (branchName) {
      await this.rawOut(['branch', force ? '-D' : '-d', branchName]).catch(() => undefined);
    }
  }

  /** Compte les commits d'avance sur `baseBranch` et les fichiers non commités dans le worktree. */
  async worktreeBranchInfo(
    worktreePath: string,
    branch: string,
    baseBranch: string,
  ): Promise<{ aheadCount: number; dirtyCount: number }> {
    let aheadCount: number;
    try {
      const out = await this.rawOut(['rev-list', '--count', `${baseBranch}..${branch}`]);
      aheadCount = Number.parseInt(out.trim(), 10) || 0;
    } catch {
      aheadCount = 0;
    }
    let dirtyCount = 0;
    if (existsSync(worktreePath)) {
      try {
        const wt = new WorktreeGit(worktreePath);
        const st = await wt.rawOut(['status', '--porcelain=v1', '-z']);
        dirtyCount = st.split('\0').filter(Boolean).length;
      } catch {
        dirtyCount = 0;
      }
    }
    return { aheadCount, dirtyCount };
  }

  /**
   * Fusionne séquentiellement les branches de worktrees vers `targetBranch` :
   * - commite automatiquement les modifications en cours dans chaque worktree,
   * - vérifie que le dépôt principal est propre avant de toucher à `targetBranch`,
   * - annule (`merge --abort`) en cas de conflit sur une branche sans perdre le worktree,
   * - supprime les worktrees et branches fusionnés proprement si `deleteAfterMerge`.
   */
  async mergeWorktreeBranches(
    items: Array<{
      sessionId: string;
      sessionTitle: string;
      branch: string;
      worktreePath: string;
    }>,
    targetBranch: string,
    deleteAfterMerge = true,
  ): Promise<{
    merged: Array<{ sessionId: string; branch: string; commits: number }>;
    conflicts: Array<{ sessionId: string; branch: string; message: string }>;
    skipped: Array<{ sessionId: string; branch: string; reason: string }>;
  }> {
    const mainStatus = await this.pg.status();
    if (mainStatus.state !== 'repo') {
      throw new ProtocolError('not_a_git_repo', "Ce dossier n'est pas un dépôt Git");
    }
    if (mainStatus.operation) {
      throw new ProtocolError(
        'git_error',
        'Une opération Git est déjà en cours dans le dépôt principal.',
      );
    }
    if (mainStatus.files.length > 0) {
      throw new ProtocolError(
        'git_error',
        'Le dépôt principal contient des modifications non commitées. Commite ou remise-les avant de fusionner les branches des agents.',
      );
    }

    for (const item of items) {
      if (!existsSync(item.worktreePath)) continue;
      const wt = new WorktreeGit(item.worktreePath);
      const rawSt = await wt.rawOut(['status', '--porcelain=v1', '-z']).catch(() => '');
      if (rawSt.split('\0').filter(Boolean).length > 0) {
        await wt.rawOut(['add', '-A']);
        const safeTitle = item.sessionTitle.replace(/[\0\r\n"]+/g, ' ').trim() || item.sessionId;
        const wtCommitGit = simpleGit({ baseDir: item.worktreePath }).env({
          ...worktreeGitEnv(),
          GIT_AUTHOR_NAME: process.env['GIT_AUTHOR_NAME'] || 'Lumio',
          GIT_AUTHOR_EMAIL: process.env['GIT_AUTHOR_EMAIL'] || 'lumio@local',
          GIT_COMMITTER_NAME: process.env['GIT_COMMITTER_NAME'] || 'Lumio',
          GIT_COMMITTER_EMAIL: process.env['GIT_COMMITTER_EMAIL'] || 'lumio@local',
        });
        await wtCommitGit.raw(['commit', '-m', `chore(lumio): sauvegarde travail (${safeTitle})`]);
      }
    }

    if (mainStatus.branch !== targetBranch) {
      await this.rawOut(['checkout', targetBranch]);
    }

    const merged: Array<{ sessionId: string; branch: string; commits: number }> = [];
    const conflicts: Array<{ sessionId: string; branch: string; message: string }> = [];
    const skipped: Array<{ sessionId: string; branch: string; reason: string }> = [];

    for (const item of items) {
      let commits: number;
      try {
        const out = await this.rawOut(['rev-list', '--count', `${targetBranch}..${item.branch}`]);
        commits = Number.parseInt(out.trim(), 10) || 0;
      } catch (e) {
        skipped.push({ sessionId: item.sessionId, branch: item.branch, reason: errText(e) });
        continue;
      }
      if (commits === 0) {
        skipped.push({
          sessionId: item.sessionId,
          branch: item.branch,
          reason: 'Aucune modification par rapport à ' + targetBranch,
        });
        if (deleteAfterMerge) {
          await this.removeWorktree(item.worktreePath, item.branch, true);
        }
        continue;
      }

      const safeTitle = item.sessionTitle.replace(/[\0\r\n"]+/g, ' ').trim() || item.sessionId;
      try {
        const mergeOut = await this.rawOut([
          'merge',
          '--no-ff',
          item.branch,
          '-m',
          `Merge ${item.branch} (${safeTitle})`,
        ]);
        const after = await this.pg.status();
        if (after.operation === 'merge' || after.files.some((f) => f.status === 'conflicted')) {
          await this.rawOut(['merge', '--abort']).catch(() => undefined);
          conflicts.push({
            sessionId: item.sessionId,
            branch: item.branch,
            message: mergeOut.trim() || `Conflit lors de la fusion de ${item.branch}`,
          });
          continue;
        }
        merged.push({ sessionId: item.sessionId, branch: item.branch, commits });
        if (deleteAfterMerge) {
          await this.removeWorktree(item.worktreePath, item.branch, false);
        }
      } catch (e) {
        await this.rawOut(['merge', '--abort']).catch(() => undefined);
        conflicts.push({
          sessionId: item.sessionId,
          branch: item.branch,
          message: errText(e),
        });
      }
    }

    return { merged, conflicts, skipped };
  }

  /** Capture un snapshot complet (fichiers suivis + non suivis) sans toucher à l'index réel. */
  async createSnapshot(label = 'checkpoint'): Promise<string | null> {
    if ((await this.pg.state()) !== 'repo') return null;
    if (!(await this.hasHead())) return null;
    const tmpIndex = path.join(tmpdir(), `lumio-idx-${randomUUID()}`);
    const env = {
      ...worktreeGitEnv(),
      GIT_INDEX_FILE: tmpIndex,
      GIT_AUTHOR_NAME: process.env['GIT_AUTHOR_NAME'] || 'Lumio',
      GIT_AUTHOR_EMAIL: process.env['GIT_AUTHOR_EMAIL'] || 'lumio@local',
      GIT_COMMITTER_NAME: process.env['GIT_COMMITTER_NAME'] || 'Lumio',
      GIT_COMMITTER_EMAIL: process.env['GIT_COMMITTER_EMAIL'] || 'lumio@local',
    };
    const snapGit = simpleGit({ baseDir: this.root }).env(env);
    try {
      await snapGit.raw(['read-tree', 'HEAD']);
      await snapGit.raw(['add', '-A']);
      const treeSha = (await snapGit.raw(['write-tree'])).trim();
      const safeLabel = label.replace(/[\0\r\n]+/g, ' ').trim() || 'checkpoint';
      const commitSha = (
        await snapGit.raw(['commit-tree', treeSha, '-p', 'HEAD', '-m', `lumio-cp: ${safeLabel}`])
      ).trim();
      return commitSha;
    } finally {
      rmSync(tmpIndex, { force: true });
    }
  }

  /** Tout ce que la branche apporte depuis `base`, fichiers non commités et non suivis compris. */
  async diffSince(base: string): Promise<string> {
    const snapshot = await this.createSnapshot('relecture');
    if (!snapshot) return '';
    const from = (await this.rawOut(['merge-base', base, 'HEAD'])).trim();
    return this.rawOut(['diff', '--no-color', '--no-ext-diff', from, snapshot]);
  }

  /** Restaure l'arbre de travail exact d'un snapshot créé par `createSnapshot`. */
  async restoreSnapshot(commitSha: string): Promise<void> {
    const parentSha = (await this.rawOut(['rev-parse', `${commitSha}^`])).trim();
    await this.rawOut(['reset', '--hard', parentSha]);
    await this.rawOut(['read-tree', '--reset', '-u', commitSha]);
    await this.rawOut(['clean', '-fd']);
    await this.rawOut(['reset', '--mixed', parentSha]);
  }
}
