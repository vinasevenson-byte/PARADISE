import type { AccountProfile, Project } from '../types';

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

/** Aspas simples seguras para Bash/sh. */
export function shQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** Aspas simples seguras para PowerShell (nada é interpolado dentro de '...'). */
export function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

const SAFE_ALIAS = /^[A-Za-z0-9._-]+$/;
const SAFE_FOLDER = /^[A-Za-z0-9._-]+$/;

/** Nome de pasta local seguro (sem separadores nem `..`), com fallback para o slug. */
function safeFolderName(project: Project): string {
  const candidates = [project.localFolderName, project.git?.repo, project.slug, slugify(project.name)];
  for (const c of candidates) {
    if (c && SAFE_FOLDER.test(c) && c !== '.' && c !== '..') return c;
  }
  return 'projeto';
}

/** Aceita só URLs Git reconhecíveis — nunca algo que o git possa ler como opção (`--upload-pack=...`). */
function isSafeGitUrl(url: string): boolean {
  return /^(https:\/\/|ssh:\/\/|git@[A-Za-z0-9._-]+:)[^\s'"`$;&|<>]+$/.test(url);
}

export function getEffectiveSshUrl(project: Project, account?: AccountProfile): string | undefined {
  const ssh = project.git?.sshUrl;
  if (!ssh) return undefined;
  if (account?.sshHostAlias && SAFE_ALIAS.test(account.sshHostAlias) && !account.sshHostAlias.startsWith('-')) {
    // Substitui git@github.com:owner/repo.git -> git@<alias>:owner/repo.git
    return ssh.replace(/^git@[^:]+:/, `git@${account.sshHostAlias}:`);
  }
  return ssh;
}

export function getCloneCommand(
  project: Project,
  protocol: 'https' | 'ssh' = 'https',
  account?: AccountProfile
): string {
  if (!project.git) return '';
  const url = protocol === 'ssh' ? (getEffectiveSshUrl(project, account) || project.git.cloneUrl) : project.git.cloneUrl;
  if (!url || !isSafeGitUrl(url)) return '# URL Git inválida ou insegura — verifique o cadastro do projeto';
  const folder = safeFolderName(project);
  return `git clone -- ${url} ${folder}`;
}

export function getVsCodeCloneUri(project: Project): string | undefined {
  if (!project.git?.cloneUrl) return undefined;
  return `vscode://vscode.git/clone?url=${encodeURIComponent(project.git.cloneUrl)}`;
}

function oneLine(text: string): string {
  return String(text || '').replace(/[\r\n]+/g, ' ');
}

export function getPowerShellBootstrapScript(
  project: Project,
  protocol: 'https' | 'ssh' = 'https',
  account?: AccountProfile,
  workspaceDir = '$HOME\\Projetos'
): string {
  if (!project.git) return '# Projeto sem repositório Git vinculado';
  const folder = safeFolderName(project);
  const cloneCmd = getCloneCommand(project, protocol, account);
  // workspaceDir padrão usa $HOME de propósito; valores customizados vão entre aspas duplas sem `$(`/crase.
  const ws = workspaceDir.replace(/[`"]/g, '').replace(/\$\(/g, '');
  const lines: string[] = [
    `# Bootstrap rápido — ${oneLine(project.name)}`,
    `New-Item -ItemType Directory -Force -Path "${ws}" | Out-Null`,
    `Set-Location "${ws}"`,
    `if (-not (Test-Path ${psQuote(folder)})) { ${cloneCmd} }`,
    `Set-Location ${psQuote(folder)}`,
  ];

  if (account?.gitName) {
    lines.push(`git config user.name ${psQuote(account.gitName)}`);
  }
  if (account?.gitEmail) {
    lines.push(`git config user.email ${psQuote(account.gitEmail)}`);
  }

  if (project.setupCommands && project.setupCommands.length > 0) {
    lines.push('# ⚠ Comandos de setup cadastrados no projeto — revise antes de executar:');
    lines.push(...project.setupCommands.map(oneLine));
  } else {
    lines.push(`if (Test-Path "package.json") { npm install }`);
  }

  lines.push(`code .`);
  return lines.join('\n');
}

export function getBashBootstrapScript(
  project: Project,
  protocol: 'https' | 'ssh' = 'https',
  account?: AccountProfile,
  workspaceDir = '~/projetos'
): string {
  if (!project.git) return '# Projeto sem repositório Git vinculado';
  const folder = safeFolderName(project);
  const cloneCmd = getCloneCommand(project, protocol, account);
  // Mantém `~` expansível; remove caracteres de substituição de comando de valores customizados.
  const ws = workspaceDir.replace(/[`"';&|<>\s]/g, '').replace(/\$\(/g, '');
  const lines: string[] = [
    `# Bootstrap rápido — ${oneLine(project.name)}`,
    `mkdir -p ${ws} && cd ${ws}`,
    `[ -d ${shQuote(folder)} ] || ${cloneCmd}`,
    `cd ${shQuote(folder)}`,
  ];

  if (account?.gitName) {
    lines.push(`git config user.name ${shQuote(account.gitName)}`);
  }
  if (account?.gitEmail) {
    lines.push(`git config user.email ${shQuote(account.gitEmail)}`);
  }

  if (project.setupCommands && project.setupCommands.length > 0) {
    lines.push('# ⚠ Comandos de setup cadastrados no projeto — revise antes de executar:');
    lines.push(...project.setupCommands.map(oneLine));
  } else {
    lines.push(`[ -f package.json ] && npm install`);
  }

  lines.push(`code .`);
  return lines.join('\n');
}

export function getSshConfigSnippet(account: AccountProfile): string {
  const hostName = account.provider === 'gitlab' ? 'gitlab.com' : 'github.com';
  const alias = account.sshHostAlias || `${hostName}-${slugify(account.label || account.username || 'conta')}`;
  const keyPath = account.sshKeyPath || `~/.ssh/id_ed25519_${slugify(account.label || 'conta')}`;
  return [
    `# Adicione em ~/.ssh/config`,
    `Host ${alias}`,
    `  HostName ${hostName}`,
    `  User git`,
    `  IdentityFile ${keyPath}`,
    `  IdentitiesOnly yes`,
  ].join('\n');
}

export function getSshKeygenCommand(account: AccountProfile): string {
  const email = account.gitEmail || account.email || 'seu-email@exemplo.com';
  const keyPath = account.sshKeyPath || `~/.ssh/id_ed25519_${slugify(account.label || 'conta')}`;
  // `~/` precisa ficar fora das aspas para o shell expandir.
  const keyArg = keyPath.startsWith('~/') ? `~/${shQuote(keyPath.slice(2))}` : shQuote(keyPath);
  return `ssh-keygen -t ed25519 -C ${shQuote(email)} -f ${keyArg}`;
}
