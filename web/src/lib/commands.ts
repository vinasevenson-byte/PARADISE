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

export function getEffectiveSshUrl(project: Project, account?: AccountProfile): string | undefined {
  const ssh = project.git?.sshUrl;
  if (!ssh) return undefined;
  if (account?.sshHostAlias) {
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
  const folder = project.localFolderName && project.localFolderName !== project.git.repo
    ? ` "${project.localFolderName}"`
    : '';
  return `git clone ${url}${folder}`;
}

export function getVsCodeCloneUri(project: Project): string | undefined {
  if (!project.git?.cloneUrl) return undefined;
  return `vscode://vscode.git/clone?url=${encodeURIComponent(project.git.cloneUrl)}`;
}

export function getPowerShellBootstrapScript(
  project: Project,
  protocol: 'https' | 'ssh' = 'https',
  account?: AccountProfile,
  workspaceDir = '$HOME\\Projetos'
): string {
  if (!project.git) return '# Projeto sem repositório Git vinculado';
  const folder = project.localFolderName || project.git.repo || project.slug;
  const cloneCmd = getCloneCommand(project, protocol, account);
  const lines: string[] = [
    `# Bootstrap rápido — ${project.name}`,
    `New-Item -ItemType Directory -Force -Path "${workspaceDir}" | Out-Null`,
    `Set-Location "${workspaceDir}"`,
    `if (-not (Test-Path "${folder}")) { ${cloneCmd} }`,
    `Set-Location "${folder}"`,
  ];

  if (account?.gitName) {
    lines.push(`git config user.name "${account.gitName}"`);
  }
  if (account?.gitEmail) {
    lines.push(`git config user.email "${account.gitEmail}"`);
  }

  if (project.setupCommands && project.setupCommands.length > 0) {
    lines.push(...project.setupCommands);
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
  const folder = project.localFolderName || project.git.repo || project.slug;
  const cloneCmd = getCloneCommand(project, protocol, account);
  const lines: string[] = [
    `# Bootstrap rápido — ${project.name}`,
    `mkdir -p ${workspaceDir} && cd ${workspaceDir}`,
    `[ -d "${folder}" ] || ${cloneCmd}`,
    `cd "${folder}"`,
  ];

  if (account?.gitName) {
    lines.push(`git config user.name "${account.gitName}"`);
  }
  if (account?.gitEmail) {
    lines.push(`git config user.email "${account.gitEmail}"`);
  }

  if (project.setupCommands && project.setupCommands.length > 0) {
    lines.push(...project.setupCommands);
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
  return `ssh-keygen -t ed25519 -C "${email}" -f "${keyPath}"`;
}
