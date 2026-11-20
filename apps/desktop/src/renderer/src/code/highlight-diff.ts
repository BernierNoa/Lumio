import { refractor } from 'refractor/core';
import bash from 'refractor/bash';
import c from 'refractor/c';
import cpp from 'refractor/cpp';
import css from 'refractor/css';
import go from 'refractor/go';
import java from 'refractor/java';
import javascript from 'refractor/javascript';
import json from 'refractor/json';
import jsx from 'refractor/jsx';
import markdown from 'refractor/markdown';
import markup from 'refractor/markup';
import powershell from 'refractor/powershell';
import python from 'refractor/python';
import rust from 'refractor/rust';
import sql from 'refractor/sql';
import toml from 'refractor/toml';
import tsx from 'refractor/tsx';
import typescript from 'refractor/typescript';
import yaml from 'refractor/yaml';

for (const lang of [
  bash,
  c,
  cpp,
  css,
  go,
  java,
  javascript,
  json,
  jsx,
  markdown,
  markup,
  powershell,
  python,
  rust,
  sql,
  toml,
  tsx,
  typescript,
  yaml,
])
  refractor.register(lang);

/** Adaptateur : react-diff-view attend une liste de nœuds, refractor 5 renvoie une racine. */
export const diffRefractor = {
  highlight: (code: string, language: string) => refractor.highlight(code, language).children,
};
