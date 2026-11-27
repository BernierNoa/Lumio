import type { SkillDraft, SkillImportItem, SkillInfo } from '@lumio/protocol';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { CoreError, type CoreClient } from '../core/client';

export interface SkillsUiState {
  skills: SkillInfo[];
  loaded: boolean;
  error: string | null;
}

/**
 * Skills de la machine affichée : ceux de Lumio (créés, importés, modifiables) et ceux de Claude Code (à cocher).
 * Les méthodes d'écriture lèvent l'erreur du cœur : le formulaire l'affiche à côté du champ.
 */
export class SkillsController {
  readonly store: StoreApi<SkillsUiState> = createStore<SkillsUiState>(() => ({
    skills: [],
    loaded: false,
    error: null,
  }));

  constructor(private readonly client: CoreClient) {}

  private set(skills: SkillInfo[]): void {
    this.store.setState({ skills, loaded: true, error: null });
  }

  async refresh(): Promise<void> {
    try {
      const r = await this.client.request({ type: 'skills.list' });
      if (r.command === 'skills.list') this.set(r.data.skills);
    } catch (e) {
      if (!(e instanceof CoreError && e.code === 'unavailable'))
        this.store.setState({ error: e instanceof Error ? e.message : String(e) });
    }
  }

  async get(name: string): Promise<SkillDraft> {
    const r = await this.client.request({ type: 'skills.get', name });
    if (r.command !== 'skills.get') throw new Error('Réponse inattendue');
    return r.data.skill;
  }

  async save(skill: SkillDraft, previousName?: string): Promise<void> {
    const r = await this.client.request({
      type: 'skills.save',
      skill,
      ...(previousName ? { previousName } : {}),
    });
    if (r.command === 'skills.save') this.set(r.data.skills);
  }

  async remove(name: string): Promise<void> {
    const r = await this.client.request({ type: 'skills.remove', name });
    if (r.command === 'skills.remove') this.set(r.data.skills);
  }

  async setEnabled(skillId: string, enabled: boolean): Promise<void> {
    try {
      const r = await this.client.request({ type: 'skills.setEnabled', skillId, enabled });
      if (r.command === 'skills.setEnabled') this.set(r.data.skills);
    } catch (e) {
      this.store.setState({ error: e instanceof Error ? e.message : String(e) });
    }
  }

  async importPreview(): Promise<{ path: string; items: SkillImportItem[] }> {
    const r = await this.client.request({ type: 'skills.importPreview' });
    if (r.command !== 'skills.importPreview') throw new Error('Réponse inattendue');
    return r.data;
  }

  async import(names: string[]): Promise<void> {
    const r = await this.client.request({ type: 'skills.import', names });
    if (r.command === 'skills.import') this.set(r.data.skills);
  }
}
